import {glesImports} from '../src/runtime/graphics/gles.ts';
import {floatBits} from '../src/runtime/ios/abi/scalars.ts';

const Vertices = 1024, Normals = 2048, Values = 512, Pixel = 256;
const FRONT_AND_BACK = 0x408, LIGHTING = 0xb50, LIGHT0 = 0x4000, TWO_SIDE = 0xb52;
const DIFFUSE = 0x1201, AMBIENT = 0x1200, POSITION = 0x1203, SPOT_DIRECTION = 0x1204, SPOT_CUTOFF = 0x1206;

/** Draws lit triangles through the OpenGL ES 1 calls and compares the pixels with the equation. */
export function renderLighting(kind) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const gl = canvas.getContext(kind, {alpha:false, antialias:false, preserveDrawingBuffer:true});
  const memory = new Uint8Array(65536);
  const cpu = {read:(at, length) => memory.slice(at, at + length), write:(at, bytes) => memory.set(bytes, at)};
  const funcs = glesImports(cpu, {string:() => 0}, () => gl, undefined, {currentAPI:() => 1, currentContext:() => 1});
  const call = (name, ...args) => funcs['_gl' + name](i => args[i] ?? 0);
  const floats = (at, values) => { cpu.write(at, new Uint8Array(new Float32Array(values).buffer)); return at; };
  const vector = (name, target, parameter, values) => call(name, target, parameter, floats(Values, values));
  const draw = (normal, winding = [-1,-1,0, 3,-1,0, -1,3,0]) => {
    floats(Vertices, winding); floats(Normals, [...normal, ...normal, ...normal]);
    call('VertexPointer', 3, gl.FLOAT, 0, Vertices); call('NormalPointer', gl.FLOAT, 0, Normals);
    call('DrawArrays', gl.TRIANGLES, 0, 3);
    const error = gl.getError();
    if (error) throw Error(`${kind}: GL error ${error}`);
    gl.readPixels(8, 8, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, memory.subarray(Pixel, Pixel + 4));
    return [...memory.subarray(Pixel, Pixel + 3)];
  };
  const results = {};
  const expect = (name, actual, expected) => {
    results[name] = actual;
    if (actual.some((value, i) => Math.abs(value - expected[i]) > 2)) throw Error(`${kind} ${name}: ${actual} is not ${expected}`);
  };
  call('EnableClientState', 0x8074); call('EnableClientState', 0x8075);
  call('Enable', LIGHTING); call('Enable', LIGHT0);
  vector('Materialfv', FRONT_AND_BACK, AMBIENT, [0,0,1,1]);
  vector('Materialfv', FRONT_AND_BACK, DIFFUSE, [0,1,0,1]);
  expect('facing', draw([0,0,1]), [0,255,51]);
  expect('tilted', draw([Math.sqrt(3) / 2, 0, 0.5]), [0,128,51]);
  expect('away', draw([0,0,-1]), [0,0,51]);
  const reversed = [-1,-1,0, -1,3,0, 3,-1,0];
  call('LightModelf', TWO_SIDE, floatBits(1));
  expect('back face', draw([0,0,-1], reversed), [0,255,51]);
  call('LightModelf', TWO_SIDE, 0);
  vector('Lightfv', LIGHT0, POSITION, [0,0,1,1]);
  vector('Lightfv', LIGHT0, SPOT_DIRECTION, [0,0,1]);
  call('Lightf', LIGHT0, SPOT_CUTOFF, floatBits(30));
  expect('outside the spot', draw([0,0,1]), [0,0,51]);
  call('Disable', LIGHTING);
  call('Color4f', ...[1,0.5,0,1].map(floatBits));
  expect('unlit', draw([0,0,1]), [255,128,0]);
  return {kind, ...results};
}
