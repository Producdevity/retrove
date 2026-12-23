import {fixedGuest} from './fixed-function-browser.mjs';

const Out = 512, TEXTURE = 0xde1, UBYTE = 0x1401, FLOAT = 0x1406, FIXED = 0x140c, RGBA = 0x1908;
const HALF_FLOAT = 0x8d61, FRAMEBUFFER = 0x8d40, COLOR0 = 0x8ce0, COMPLETE = 0x8cd5;
const RED = [255,0,0], GREEN = [0,255,0], BLUE = [0,0,255], WHITE = [255,255,255], BLACK = [0,0,0];
const quad = Float32Array.of(-1,-1, 1,-1, -1,1, 1,1);
const VERTEX = `attribute vec2 position; varying vec2 uv;
void main() { uv = position * 0.5 + 0.5; gl_Position = vec4(position, 0.0, 1.0); }`;

/** An OpenGL ES 2.0 guest with helpers for programs and quads. */
function guest(kind) {
  const x = fixedGuest(kind, 2), {call, put, word, memory} = x;
  const text = value => put(new TextEncoder().encode(value + '\0'));
  const string = at => new TextDecoder().decode(memory.subarray(at, memory.indexOf(0, at)));
  const shader = (type, source) => {
    const name = call('CreateShader', type);
    call('ShaderSource', name, 1, put(Uint32Array.of(text(source))), 0); call('CompileShader', name);
    call('GetShaderiv', name, 0x8b81, Out);
    if (!word()) { call('GetShaderInfoLog', name, 1000, 0, 4000 + Out); throw Error(string(4000 + Out)); }
    return name;
  };
  const program = (vertex, fragment, bindings = {}) => {
    const name = call('CreateProgram');
    call('AttachShader', name, shader(0x8b31, vertex)); call('AttachShader', name, shader(0x8b30, fragment));
    for (const [attribute, index] of Object.entries(bindings)) call('BindAttribLocation', name, index, text(attribute));
    call('LinkProgram', name); call('GetProgramiv', name, 0x8b82, Out);
    if (!word()) { call('GetProgramInfoLog', name, 1000, 0, 4000 + Out); throw Error('link: ' + string(4000 + Out)); }
    call('UseProgram', name);
    return {name, uniform:name2 => call('GetUniformLocation', name, text(name2)), attribute:name2 => call('GetAttribLocation', name, text(name2))};
  };
  const draw = (count = 4) => call('DrawArrays', 5, 0, count);
  const arrays = data => { call('VertexAttribPointer', 0, 2, FLOAT, 0, 0, put(data)); call('EnableVertexAttribArray', 0); };
  const target = texture => {
    call('GenFramebuffers', 1, Out); const name = word();
    call('BindFramebuffer', FRAMEBUFFER, name); call('FramebufferTexture2D', FRAMEBUFFER, COLOR0, TEXTURE, texture, 0);
    if (call('CheckFramebufferStatus', FRAMEBUFFER) !== COMPLETE) throw Error(`${kind} incomplete framebuffer`);
    return name;
  };
  const extensions = string(call('GetString', 0x1f03)).split(' ');
  return {...x, kind, string, text, shader, program, draw, arrays, target, extensions, has:name => extensions.includes('GL_' + name)};
}

function shaders(x) {
  const {call, program, draw, arrays, pixel, expect, noError, clear, has, texture, gl} = x;
  arrays(quad);
  // Only declarations the device accepts; "texture" and "sample" are words of GLSL ES 3.00.
  const named = program(VERTEX, `#extension GL_OES_standard_derivatives : enable
precision mediump float; varying vec2 uv; uniform sampler2D texture; uniform vec4 sample[2];
void main() { gl_FragColor = vec4(fwidth(uv.x) * 16.0 * 0.5, texture2D(texture, uv).g, sample[1].z, 1.0); }`, {position:0});
  texture(1, 1, [[0,255,0,255]]);
  call('Uniform1i', named.uniform('texture'), 0);
  call('Uniform4fv', named.uniform('sample[0]'), 2, x.put(Float32Array.of(0,0,0,0, 0,0,1,0)));
  clear(); draw(); noError('derivatives');
  expect('derivatives', pixel(8, 8), [128,255,255]);
  call('GetActiveUniform', named.name, 0, 64, 0, Out, Out + 4, Out + 8);
  if (!['texture', 'sample[0]'].includes(x.string(Out + 8))) throw Error('Uniform is called ' + x.string(Out + 8));
  if (has('EXT_shader_texture_lod')) {
    const lod = program(VERTEX, `#extension GL_EXT_shader_texture_lod : require
precision mediump float; varying vec2 uv; uniform sampler2D map;
void main() { gl_FragColor = texture2DLodEXT(map, uv, 1.0); }`, {position:0});
    texture(2, 2, [RED,RED,RED,RED].map(c => [...c, 255]));
    call('TexParameteri', TEXTURE, 0x2801, 0x2700);
    call('TexImage2D', TEXTURE, 1, RGBA, 1, 1, 0, RGBA, UBYTE, x.put(Uint8Array.of(0,0,255,255)));
    call('Uniform1i', lod.uniform('map'), 0); clear(); draw(); noError('texture level');
    expect('texture level', pixel(8, 8), BLUE);
  }
  if (has('EXT_shadow_samplers')) {
    const shadow = program(VERTEX, `#extension GL_EXT_shadow_samplers : require
precision mediump float; varying vec2 uv; uniform sampler2DShadow map;
void main() { gl_FragColor = vec4(shadow2DEXT(map, vec3(uv, uv.x))); }`, {position:0});
    call('GenTextures', 1, Out); call('BindTexture', TEXTURE, x.word());
    call('TexImage2D', TEXTURE, 0, 0x1902, 1, 1, 0, 0x1902, 0x1405, x.put(Uint32Array.of(0x80000000)));
    for (const [name, value] of [[0x2800,0x2601],[0x2801,0x2601],[0x884c,0x884e],[0x884d,0x203]]) call('TexParameteri', TEXTURE, name, value);
    call('Uniform1i', shadow.uniform('map'), 0); clear(); draw(); noError('shadow sampler');
    expect('lit', pixel(3, 8), WHITE); expect('in shadow', pixel(12, 8), BLACK);
  }
  gl.getError();
}

const DERIVATIVES = '#extension GL_OES_standard_derivatives : enable\nprecision mediump float; varying vec2 uv;\n';
function outputs(x) {
  const {program, draw, arrays, pixel, expect, noError, clear} = x;
  arrays(quad);
  const body = `// gl_FragData is only named here.
#ifdef MANY
void main() { gl_FragData[0] = vec4(0.0, 1.0, fwidth(uv.x), 1.0); }
#else
void main() { gl_FragColor = vec4(1.0, 0.0, fwidth(uv.x), 1.0); }
#endif`;
  for (const [name, define, color] of [['colour output', '', RED], ['data output', '#define MANY\n', GREEN]]) {
    program(VERTEX, DERIVATIVES + define + body, {position:0}); clear(); draw(); noError(name);
    expect(name, pixel(8, 8), color, 20);
  }
  // GLSL ES 3.00 has no sampler arrays indexed by a loop; the extension is only named here.
  program(VERTEX, `#extension GL_EXT_shader_texture_lod : enable
precision mediump float; varying vec2 uv; uniform sampler2D maps[2];
void main() { vec4 sum = vec4(0.0, 1.0, 0.0, 1.0); for (int i = 0; i < 2; i++) sum += 0.0 * texture2D(maps[i], uv); gl_FragColor = sum; }`, {position:0});
  x.texture(1, 1, [[0,0,0,255]]); clear(); draw(); noError('untranslated fallback'); expect('untranslated fallback', pixel(8, 8), GREEN);
}

/** Shaders in two languages, deleted while attached as most engines do, and linked again. */
function lifetimes(x) {
  const {call, put, shader, text, draw, arrays, pixel, expect, noError, clear, word} = x;
  arrays(quad);
  const vertex = shader(0x8b31, VERTEX), fragment = shader(0x8b30, DERIVATIVES + 'uniform vec4 color; void main() { gl_FragColor = color + 0.0 * fwidth(uv.x); }');
  const name = call('CreateProgram'), error = () => call('GetError');
  const link = label => {
    call('LinkProgram', name); expect(label + ' error', [error()], [0], 0);
    call('GetProgramiv', name, 0x8b82, Out); expect(label, [word()], [1], 0);
    call('UseProgram', name); call('Uniform4fv', call('GetUniformLocation', name, text('color')), 1, put(Float32Array.of(0,1,0,1)));
    clear(); draw(); noError(label); expect(label + ' picture', pixel(8, 8), GREEN);
  };
  error();
  for (const object of [vertex, fragment]) { call('AttachShader', name, object); call('DeleteShader', object); }
  call('BindAttribLocation', name, 0, text('position'));
  link('first link'); link('second link');
  for (const object of [vertex, fragment]) { call('GetShaderiv', object, 0x8b80, Out); expect('delete status', [word(), call('IsShader', object)], [1, 1], 0); }
  call('GetAttachedShaders', name, 4, Out, Out + 8);
  expect('attached shaders', [word(), ...[word(Out + 8), word(Out + 12)].sort((a, b) => a - b)], [2, vertex, fragment], 0);
  for (const object of [vertex, fragment]) { call('DetachShader', name, object); expect('gone with its program', [error(), call('IsShader', object)], [0, 0], 0); }
  clear(); draw(); noError('after detaching'); expect('after detaching', pixel(8, 8), GREEN);
}

const FLAT = 'precision mediump float; uniform vec4 color; void main() { gl_FragColor = color; }';
function layouts(x) {
  const {call, put, program, draw, pixel, expect, noError, clear, word} = x;
  const flat = program(VERTEX, FLAT, {position:0});
  call('Uniform4fv', flat.uniform('color'), 1, put(Float32Array.of(0,1,0,1)));
  // WebGL refuses GLfixed, strides over 255 and unaligned elements; OpenGL ES takes them all.
  const wide = new Uint8Array(4 * 300 + 1), view = new DataView(wide.buffer);
  quad.forEach((value, i) => view.setFloat32((i >> 1) * 300 + (i % 2) * 4 + 1, value, true));
  call('GenBuffers', 2, Out); const [first, second] = [word(), word(Out + 4)];
  call('BindBuffer', 0x8892, first); call('BufferData', 0x8892, wide.length, put(wide), 0x88e4);
  call('VertexAttribPointer', 0, 2, FLOAT, 0, 300, 1); call('EnableVertexAttribArray', 0);
  clear(); draw(); noError('wide stride'); expect('wide unaligned stride', pixel(8, 8), GREEN);
  call('GetVertexAttribiv', 0, 0x889f, Out); expect('its buffer', [word()], [first], 0);
  call('BindBuffer', 0x8892, 0);
  call('VertexAttribPointer', 0, 2, FIXED, 0, 0, put(Int32Array.from(quad, value => value * 65536)));
  call('BindBuffer', 0x8893, second); call('BufferData', 0x8893, 6, put(Uint16Array.of(0,1,2)), 0x88e4);
  clear(); call('DrawElements', 4, 3, 0x1403, 0); noError('fixed elements');
  expect('fixed elements', pixel(4, 4), GREEN); expect('beyond the triangle', pixel(13, 13), BLACK);
  call('BindBuffer', 0x8893, 0);
}

function instances(x) {
  const {call, put, program, pixel, expect, noError, clear, has, arrays} = x;
  if (!has('EXT_instanced_arrays')) return;
  const small = Float32Array.from(quad, value => value / 4), white = Float32Array.of(1,1,1,1);
  const moved = program(`attribute vec2 position; attribute vec2 offset;
void main() { gl_Position = vec4(position + offset, 0.0, 1.0); }`, FLAT, {position:0, offset:3});
  call('Uniform4fv', moved.uniform('color'), 1, put(white));
  arrays(small);
  call('VertexAttribPointer', 3, 2, FLOAT, 0, 0, put(Float32Array.of(-0.5,-0.5, 0.5,0.5)));
  call('EnableVertexAttribArray', 3); call('VertexAttribDivisorEXT', 3, 1);
  clear(); call('DrawArraysInstancedEXT', 5, 0, 4, 2); noError('instanced arrays');
  expect('first instance', pixel(4, 4), WHITE); expect('second instance', pixel(12, 12), WHITE); expect('between', pixel(12, 4), BLACK);
  clear(); call('DrawElementsInstancedEXT', 4, 3, 0x1403, put(Uint16Array.of(0,1,2)), 1); noError('instanced elements');
  expect('one instance', pixel(3, 3), WHITE); expect('no second one', pixel(11, 11), BLACK);
  call('VertexAttribDivisorEXT', 3, 0); call('DisableVertexAttribArray', 3);
  if (!has('EXT_draw_instanced')) return;
  const counted = program(`#extension GL_EXT_draw_instanced : require
attribute vec2 position; void main() { gl_Position = vec4(position + float(gl_InstanceIDEXT) - 0.5, 0.0, 1.0); }`, FLAT, {position:0});
  call('Uniform4fv', counted.uniform('color'), 1, put(white));
  clear(); call('DrawArraysInstancedEXT', 5, 0, 4, 2); noError('instance number');
  expect('instance 0', pixel(4, 4), WHITE); expect('instance 1', pixel(12, 12), WHITE);
}

async function completion(x) {
  const {call, put, program, draw, arrays, noError, clear, has, word, expect} = x;
  if (!has('APPLE_sync')) return;
  program(VERTEX, FLAT, {position:0}); arrays(quad); clear();
  call('GenQueriesEXT', 2, Out); const seen = word(), hidden = word(Out + 4);
  call('BeginQueryEXT', 0x8c2f, seen); draw(); call('EndQueryEXT', 0x8c2f);
  call('Enable', 0xb71); call('DepthFunc', 0x200);
  call('BeginQueryEXT', 0x8c2f, hidden); draw(); call('EndQueryEXT', 0x8c2f); call('Disable', 0xb71);
  const fence = call('FenceSyncAPPLE', 0x9117, 0);
  if (call('ClientWaitSyncAPPLE', fence, 0, 0, 0) instanceof Promise) throw Error('The first question must not wait');
  const ONE_SECOND = 1e9;
  const waited = await call('ClientWaitSyncAPPLE', fence, 1, ONE_SECOND, 0);
  if (waited !== 0x911c && waited !== 0x911a) throw Error('Wait gave ' + waited);
  await call('GetSyncivAPPLE', fence, 0x9114, 1, 0, Out); expect('signaled', [word()], [0x9119], 0);
  await call('GetQueryObjectuivEXT', seen, 0x8866, Out); expect('seen', [word()], [1], 0);
  await call('GetQueryObjectuivEXT', hidden, 0x8866, Out); expect('hidden', [word()], [0], 0);
  call('DeleteSyncAPPLE', fence); call('DeleteQueriesEXT', 2, put(Int32Array.of(seen, hidden))); noError('completion');
}

const SAMPLE = 'precision highp float; varying vec2 uv; uniform sampler2D map; uniform vec4 scale; void main() { gl_FragColor = texture2D(map, uv) * scale; }';
function formats(x) {
  const {call, put, program, draw, arrays, pixel, expect, noError, clear, has, texture, target, gl, kind} = x;
  arrays(quad);
  const sample = program(VERTEX, SAMPLE, {position:0});
  const scale = (...values) => call('Uniform4fv', sample.uniform('scale'), 1, put(Float32Array.from(values)));
  const upload = (format, type, data) => { const name = texture(1, 1, null); call('TexImage2D', TEXTURE, 0, format, 1, 1, 0, format, type, put(data)); return name; };
  const show = name => { clear(); draw(); noError(name); return pixel(8, 8); };
  scale(1, 1, 1, 1);
  upload(0x80e1, UBYTE, Uint8Array.of(0,128,255,255)); expect('BGRA', show('BGRA'), [255,128,0]);
  upload(0x1909, FLOAT, Float32Array.of(0.5)); expect('float luminance', show('float luminance'), [128,128,128]);
  upload(RGBA, HALF_FLOAT, Uint16Array.of(0x3c00,0x3800,0,0x3c00)); expect('half float', show('half float'), [255,128,0]);
  if (has('EXT_sRGB')) { upload(0x8c42, UBYTE, Uint8Array.of(188,255,0,255)); expect('sRGB', show('sRGB'), [128,255,0]); }
  if (has('EXT_texture_rg')) { upload(0x8227, UBYTE, Uint8Array.of(255,128)); expect('RG', show('RG'), [255,128,0]); }
  if (has('OES_depth_texture') && kind === 'webgl2') { upload(0x1902, 0x1405, Uint32Array.of(0x80000000)); expect('depth', show('depth').slice(0, 1), [128]); }
  if (has('EXT_color_buffer_half_float')) {
    if (kind === 'webgl2') { target(upload(0x1907, HALF_FLOAT, Uint16Array.of(0,0,0,0))); call('BindFramebuffer', FRAMEBUFFER, 0); }
    const buffer = texture(4, 4, null); call('TexImage2D', TEXTURE, 0, RGBA, 4, 4, 0, RGBA, HALF_FLOAT, 0);
    const frame = target(buffer), white = texture(1, 1, [[255,255,255,255]]);
    call('Viewport', 0, 0, 4, 4); scale(4, 2, 1, 1); call('BindTexture', TEXTURE, white); draw(); noError('half float target');
    call('BindFramebuffer', FRAMEBUFFER, 0); call('Viewport', 0, 0, 16, 16); call('BindTexture', TEXTURE, buffer); scale(0.25, 0.25, 0.25, 1);
    expect('values over one', show('half float result'), [255,128,64]);
    call('DeleteFramebuffers', 1, put(Int32Array.of(frame))); scale(1, 1, 1, 1);
  }
  if (has('EXT_blend_minmax')) {
    texture(1, 1, [[100,200,50,255]]); clear(); draw(); call('Enable', gl.BLEND); call('BlendEquation', 0x8008);
    texture(1, 1, [[200,100,60,255]]); draw(); call('Disable', gl.BLEND); call('BlendEquation', 0x8006); noError('maximum');
    expect('maximum', pixel(8, 8), [200,200,60]);
  }
}

function storage(x) {
  const {call, put, program, draw, arrays, pixel, expect, noError, clear, has, word} = x;
  if (!has('EXT_texture_storage')) return;
  arrays(quad); const sample = program(VERTEX, SAMPLE, {position:0});
  call('Uniform4fv', sample.uniform('scale'), 1, put(Float32Array.of(1,1,1,1)));
  const make = (levels, size, format = 0x8058) => {
    call('GenTextures', 1, Out); const name = word(); call('BindTexture', TEXTURE, name);
    call('TexStorage2DEXT', TEXTURE, levels, format, size, size); call('TexParameteri', TEXTURE, 0x2801, 0x2700); call('TexParameteri', TEXTURE, 0x2800, 0x2600);
    return name;
  };
  const fill = (level, size, color, format = RGBA) => call('TexSubImage2D', TEXTURE, level, 0, 0, size, size, format, UBYTE, put(Uint8Array.from(Array(size * size).fill([...color, 255]).flat())));
  const source = make(6, 32); [RED, GREEN, BLUE].forEach((color, level) => fill(level, 32 >> level, color));
  const copy = make(5, 16); call('CopyTextureLevelsAPPLE', copy, source, 1, 2); noError('copy levels');
  clear(); draw(); expect('copied level', pixel(8, 8), GREEN);
  call('Viewport', 0, 0, 8, 8); clear(); draw(); expect('second copied level', pixel(4, 4), BLUE); call('Viewport', 0, 0, 16, 16);
  if (has('EXT_color_buffer_half_float')) {
    make(1, 1, 0x881a); call('TexSubImage2D', TEXTURE, 0, 0, 0, 1, 1, RGBA, HALF_FLOAT, put(Uint16Array.of(0x3800,0x3c00,0,0x3c00)));
    clear(); draw(); noError('half float storage'); expect('half float storage', pixel(8, 8), [128,255,0]);
  }
  make(1, 1, 0x93a1); call('TexSubImage2D', TEXTURE, 0, 0, 0, 1, 1, 0x80e1, UBYTE, put(Uint8Array.of(255,0,0,255)));
  clear(); draw(); noError('BGRA storage'); expect('BGRA storage', pixel(8, 8), BLUE);
}

/** Draws with the OpenGL ES 2.0 extensions of the emulated device and checks the pixels. */
export async function renderExtensions(kind) {
  const x = guest(kind);
  for (const scene of [shaders, outputs, lifetimes, layouts, instances, completion, formats, storage]) await scene(x);
  if (x.warnings.length) throw Error(JSON.stringify(x.warnings));
  return {kind, checks:Object.keys(x.results).length, extensions:x.extensions.length};
}
