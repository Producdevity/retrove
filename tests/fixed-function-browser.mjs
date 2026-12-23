import {glesImports} from '../src/runtime/graphics/gles.ts';
import {floatBits} from '../src/runtime/ios/abi/scalars.ts';

const Data = 1024, Out = 512, SIZE = 16;
const FIXED = 0x140c, FLOAT = 0x1406, UBYTE = 0x1401, TEXTURE = 0xde1, UNIT0 = 0x84c0;
const VERTICES = 0x8074, COORDS = 0x8078, COLORS = 0x8076;
const CROP = 0x8b9d, ENV = 0x2300, ENV_MODE = 0x2200, REPLACE = 0x1e01, MODULATE = 0x2100;
const RED = [255,0,0], GREEN = [0,255,0], BLUE = [0,0,255], WHITE = [255,255,255], BLACK = [0,0,0];
const fixed = value => Math.round(value * 65536);

/** An OpenGL ES 1.1 guest with some memory on a real context of `kind`. */
export function fixedGuest(kind, api = 1) {
  let rendering = api;
  const canvas = globalThis.document ? document.createElement('canvas') : new OffscreenCanvas(SIZE, SIZE);
  canvas.width = canvas.height = SIZE;
  const gl = canvas.getContext(kind, {alpha:false, antialias:false, preserveDrawingBuffer:true});
  const memory = new Uint8Array(1 << 18), warnings = [];
  const cpu = {read:(at, length) => memory.slice(at, at + length), write:(at, bytes) => memory.set(bytes, at)};
  let cursor = Data;
  const alloc = length => { const at = cursor; cursor += (length + 15) & ~15; return at; };
  const string = text => { const bytes = new TextEncoder().encode(text + '\0'), at = alloc(bytes.length); cpu.write(at, bytes); return at; };
  const heap = {string, alloc, free() {}};
  const funcs = glesImports(cpu, heap, () => gl, (...entry) => warnings.push(entry), {currentAPI:() => rendering, currentContext:() => rendering});
  const call = (name, ...args) => {
    const fn = funcs['_gl' + name];
    if (!fn) throw Error('Missing gl' + name);
    return fn(i => args[i] ?? 0);
  };
  const put = array => { const at = heap.alloc(array.byteLength); cpu.write(at, new Uint8Array(array.buffer.slice(0))); return at; };
  const word = (at = Out) => new DataView(memory.buffer).getInt32(at, true);
  const get = name => { call('GetIntegerv', name, Out); return word(); };
  const texture = (width, height, colors, format = 0x1908) => {
    call('GenTextures', 1, Out); const name = word();
    call('BindTexture', TEXTURE, name);
    for (const filter of [0x2800, 0x2801]) call('TexParameteri', TEXTURE, filter, 0x2600);
    call('TexImage2D', TEXTURE, 0, format, width, height, 0, format, UBYTE, colors ? put(Uint8Array.from(colors.flat())) : 0);
    return name;
  };
  const pixel = (x, y) => {
    const data = new Uint8Array(4);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return [...data];
  };
  const results = {};
  const expect = (name, actual, expected, tolerance = 2) => {
    results[name] = actual;
    const wrong = actual.length < expected.length || expected.some((value, i) => Math.abs(value - actual[i]) > tolerance);
    if (wrong) throw Error(`${kind} ${name}: ${actual} is not ${expected}`);
  };
  const noError = name => { const error = gl.getError(); if (error) throw Error(`${kind} ${name}: GL error 0x${error.toString(16)}`); };
  const clear = () => { call('ClearColor', 0, 0, 0, floatBits(1)); call('Clear', 0x4100); };
  const use = next => { rendering = next; };
  return {gl, use, call, put, word, get, texture, pixel, expect, noError, clear, results, memory, cpu, warnings};
}

const opaque = color => [...color, 255];
const quad = Float32Array.of(-1,-1, 1,-1, -1,1, 1,1);

function drawTexture(x) {
  const {gl, call, put, texture, pixel, expect, noError, clear} = x;
  texture(4, 2, [RED, GREEN, BLUE, WHITE, WHITE, BLUE, GREEN, RED].map(opaque));
  call('Enable', TEXTURE); call('TexEnvi', ENV, ENV_MODE, REPLACE);
  call('TexParameteriv', TEXTURE, CROP, put(Int32Array.of(1, 0, 2, 2)));
  clear(); call('Viewport', 0, 0, 4, 4); call('Enable', gl.CULL_FACE); call('CullFace', gl.FRONT);
  call('DrawTexfOES', ...[4, 4, 0, 8, 8].map(floatBits)); noError('draw texture');
  expect('crop bottom left', pixel(5, 5), GREEN); expect('crop bottom right', pixel(10, 5), BLUE);
  expect('crop top left', pixel(5, 10), BLUE); expect('crop top right', pixel(10, 10), GREEN);
  expect('outside', pixel(3, 5), BLACK); expect('outside right', pixel(12, 5), BLACK);
  expect('viewport kept', [...gl.getParameter(gl.VIEWPORT)], [0, 0, 4, 4], 0);
  if (!gl.isEnabled(gl.CULL_FACE)) throw Error('Lost face culling');
  // A negative height turns the picture upside down, as games with top-down images want.
  call('TexParameteriv', TEXTURE, CROP, put(Int32Array.of(0, 2, 1, -2)));
  clear(); call('DrawTexsOES', 0, 0, 0, 16, 16);
  expect('flipped bottom', pixel(8, 2), WHITE); expect('flipped top', pixel(8, 13), RED);
  clear(); call('DrawTexivOES', put(Int32Array.of(2, 2, 0, 2, 2)));
  expect('integer vector', pixel(2, 3), RED);
  clear(); call('DrawTexxOES', ...[2, 2, 0, 2, 2].map(fixed));
  expect('fixed point', pixel(3, 2), WHITE);
  call('Disable', gl.CULL_FACE); call('Viewport', 0, 0, SIZE, SIZE);
  call('Disable', TEXTURE); noError('draw texture variants');
}

function fixedArrays(x) {
  const {gl, call, put, pixel, expect, noError, clear, word} = x;
  call('EnableClientState', VERTICES);
  call('Color4f', ...[0, 1, 0, 1].map(floatBits));
  const vertices = Int32Array.from(quad, fixed);
  call('VertexPointer', 2, FIXED, 0, put(vertices));
  clear(); call('DrawArrays', gl.TRIANGLE_STRIP, 0, 4); noError('fixed client array');
  expect('fixed client array', pixel(8, 8), GREEN);
  call('GenBuffers', 1, Out); const buffer = word();
  call('BindBuffer', gl.ARRAY_BUFFER, buffer);
  call('BufferData', gl.ARRAY_BUFFER, vertices.byteLength, put(vertices), gl.STATIC_DRAW);
  call('VertexPointer', 2, FIXED, 0, 0);
  clear(); call('DrawArrays', gl.TRIANGLE_STRIP, 0, 4); noError('fixed buffer');
  expect('fixed buffer', pixel(8, 8), GREEN);
  call('BufferSubData', gl.ARRAY_BUFFER, 0, vertices.byteLength, put(Int32Array.from(quad, value => fixed(value / 4))));
  clear(); call('DrawArrays', gl.TRIANGLE_STRIP, 0, 4);
  expect('changed fixed buffer', pixel(2, 2), BLACK); expect('changed fixed buffer middle', pixel(8, 8), GREEN);
  call('BindBuffer', gl.ARRAY_BUFFER, 0);
}

function units(x) {
  const {gl, call, put, texture, pixel, expect, noError, clear} = x;
  call('EnableClientState', VERTICES); call('VertexPointer', 2, FLOAT, 0, put(quad));
  call('Color4f', ...[1, 1, 1, 1].map(floatBits));
  for (const [unit, color] of [[0, [255,128,255]], [5, [128,255,255]]]) {
    call('ActiveTexture', UNIT0 + unit); call('ClientActiveTexture', UNIT0 + unit);
    texture(1, 1, [opaque(color)]); call('Enable', TEXTURE); call('TexEnvi', ENV, ENV_MODE, MODULATE);
    call('EnableClientState', COORDS); call('TexCoordPointer', 2, FLOAT, 0, put(quad));
  }
  clear(); call('DrawArrays', gl.TRIANGLE_STRIP, 0, 4); noError('texture units');
  expect('texture units', pixel(8, 8), [128,128,255]);
  // The texture of unit 5 loses its complete mipmap and its unit then stops texturing.
  call('TexParameteri', TEXTURE, 0x2801, 0x2703);
  call('TexImage2D', TEXTURE, 0, 0x1908, 2, 2, 0, 0x1908, UBYTE, put(new Uint8Array(16)));
  clear(); call('DrawArrays', gl.TRIANGLE_STRIP, 0, 4);
  expect('incomplete texture', pixel(8, 8), [255,128,255]);
  call('TexParameteri', TEXTURE, 0x8191, 1);
  call('TexImage2D', TEXTURE, 0, 0x1908, 2, 2, 0, 0x1908, UBYTE, put(new Uint8Array(16).fill(128)));
  clear(); call('DrawArrays', gl.TRIANGLE_STRIP, 0, 4);
  expect('generated mipmap', pixel(8, 8), [128,64,128]);
  for (const unit of [5, 0]) {
    call('ActiveTexture', UNIT0 + unit); call('ClientActiveTexture', UNIT0 + unit);
    call('Disable', TEXTURE); call('DisableClientState', COORDS);
  }
}

function palette(x) {
  const {gl, call, put, pixel, expect, noError, clear} = x;
  const PALETTE = 0x8840, WEIGHTS = 0x86ad, INDICES = 0x8844;
  call('EnableClientState', VERTICES); call('VertexPointer', 2, FLOAT, 0, put(Float32Array.from(quad, value => value / 4)));
  call('Color4f', ...[1, 0, 0, 1].map(floatBits));
  call('MatrixMode', PALETTE);
  for (const [matrix, offset] of [[3, -1], [10, 0]]) {
    call('CurrentPaletteMatrixOES', matrix); call('LoadIdentity');
    call('Translatef', floatBits(offset), 0, 0);
  }
  call('Enable', PALETTE); call('EnableClientState', WEIGHTS); call('EnableClientState', INDICES);
  call('WeightPointerOES', 2, FLOAT, 0, put(new Float32Array(8).fill(0.5)));
  call('MatrixIndexPointerOES', 2, UBYTE, 0, put(Uint8Array.of(3,10, 3,10, 3,10, 3,10)));
  clear(); call('DrawArrays', gl.TRIANGLE_STRIP, 0, 4); noError('matrix palette');
  expect('palette blend', pixel(4, 8), RED); expect('palette moved away', pixel(9, 8), BLACK);
  call('DisableClientState', WEIGHTS);
  clear(); call('DrawArrays', gl.TRIANGLE_STRIP, 0, 4);
  expect('palette without weights', pixel(4, 8), BLACK);
  call('Disable', PALETTE); call('DisableClientState', INDICES); call('MatrixMode', 0x1700);
}

function points(x) {
  const {gl, call, put, pixel, expect, noError, clear} = x;
  call('VertexPointer', 2, FLOAT, 0, put(Float32Array.of(0, 0)));
  call('Color4f', ...[1, 1, 1, 1].map(floatBits)); call('PointSize', floatBits(12));
  call('Enable', 0xb10); clear(); call('DrawArrays', gl.POINTS, 0, 1); noError('smooth point');
  expect('round point', pixel(8, 8), WHITE); expect('round point corner', pixel(2, 2), BLACK);
  call('Disable', 0xb10); clear(); call('DrawArrays', gl.POINTS, 0, 1);
  expect('square point corner', pixel(2, 2), WHITE);
}

/** Matrix palette with points whose size falls with the distance of the blended position. */
function palettePoints(x) {
  const {gl, call, put, pixel, expect, noError, clear} = x;
  const PALETTE = 0x8840, WEIGHTS = 0x86ad, INDICES = 0x8844, ATTENUATION = 0x8129;
  call('VertexPointer', 2, FLOAT, 0, put(Float32Array.of(0, 0)));
  call('Color4f', ...[0, 1, 0, 1].map(floatBits)); call('PointSize', floatBits(12));
  call('MatrixMode', PALETTE); call('CurrentPaletteMatrixOES', 2); call('LoadIdentity'); call('Translatef', 0, 0, floatBits(1));
  call('Enable', PALETTE); call('EnableClientState', WEIGHTS); call('EnableClientState', INDICES);
  call('WeightPointerOES', 1, FLOAT, 0, put(Float32Array.of(1))); call('MatrixIndexPointerOES', 1, UBYTE, 0, put(Uint8Array.of(2)));
  const shown = (name, squared) => {
    call('PointParameterfv', ATTENUATION, put(Float32Array.of(0, 0, squared)));
    clear(); call('DrawArrays', gl.POINTS, 0, 1); noError(name); return pixel(4, 8);
  };
  expect('attenuated palette point', shown('attenuated palette point', 1), GREEN);
  expect('smaller palette point', shown('smaller palette point', 9), BLACK); expect('its centre', pixel(8, 8), GREEN);
  call('PointParameterfv', ATTENUATION, put(Float32Array.of(1, 0, 0)));
  call('Disable', PALETTE); call('DisableClientState', WEIGHTS); call('DisableClientState', INDICES); call('MatrixMode', 0x1700);
}

/** A divisor that an OpenGL ES 2.0 context set on the attribute that holds the vertices here. */
function divisors(x) {
  const {gl, use, call, put, pixel, expect, noError, clear} = x;
  call('VertexPointer', 2, FLOAT, 0, put(quad)); call('Color4f', ...[0, 0, 1, 1].map(floatBits));
  use(2); call('VertexAttribDivisorEXT', 0, 1); use(1);
  clear(); call('DrawArrays', gl.TRIANGLE_STRIP, 0, 4); noError('foreign divisor');
  expect('arrays without divisor', pixel(8, 8), BLUE);
  clear(); call('DrawTexiOES', 0, 0, 0, 16, 16); noError('rectangle with foreign divisor');
  expect('rectangle without divisor', pixel(8, 8), BLUE);
  use(2); call('GetVertexAttribiv', 0, 0x88fe, Out); expect('divisor kept', [x.word()], [1], 0);
  call('VertexAttribDivisorEXT', 0, 0); use(1);
}

function paletted(x) {
  const {gl, call, put, pixel, expect, noError, clear, texture} = x;
  texture(2, 2, null);
  // PALETTE4_RGB8: sixteen colours, then a two by two and a one by one level.
  const data = new Uint8Array(16 * 3 + 2 + 1);
  data.set([...RED, ...GREEN, ...BLUE, ...WHITE]); data.set([0x01, 0x23, 0x20], 48);
  call('CompressedTexImage2D', TEXTURE, 0xffffffff, 0x8b90, 2, 2, 0, data.length, put(data)); noError('paletted texture');
  call('Enable', TEXTURE); call('TexEnvi', ENV, ENV_MODE, REPLACE);
  call('TexParameteriv', TEXTURE, CROP, put(Int32Array.of(0, 0, 2, 2)));
  clear(); call('DrawTexiOES', 0, 0, 0, 16, 16); noError('paletted draw');
  expect('palette texel', pixel(12, 4), GREEN); expect('palette texel above', pixel(4, 12), BLUE);
  call('Disable', TEXTURE);
}

function colorArray(x) {
  const {gl, call, put, pixel, expect, noError, clear} = x;
  call('VertexPointer', 2, FLOAT, 0, put(quad));
  call('EnableClientState', COLORS); call('ColorPointer', 4, UBYTE, 0, put(new Uint8Array(16).fill(255)));
  const FOG = 0xb60; call('Enable', FOG); call('Fogx', 0xb65, 0x2601);
  call('Fogf', 0xb63, 0); call('Fogf', 0xb64, floatBits(2)); call('Fogfv', 0xb66, put(Float32Array.of(0, 0, 0, 1)));
  call('LoadIdentity'); call('Translatef', 0, 0, floatBits(-1));
  clear(); call('DrawArrays', gl.TRIANGLE_STRIP, 0, 4); noError('fog');
  expect('half fogged', pixel(8, 8), [128,128,128]);
  call('Disable', FOG); call('LoadIdentity'); call('DisableClientState', COLORS);
}

/** Draws with the OpenGL ES 1.1 calls and checks the pixels. */
export function renderFixedFunction(kind) {
  const guest = fixedGuest(kind);
  for (const scene of [drawTexture, fixedArrays, units, palette, points, palettePoints, divisors, paletted, colorArray]) scene(guest);
  if (guest.warnings.length) throw Error(JSON.stringify(guest.warnings));
  return {kind, checks:Object.keys(guest.results).length};
}
