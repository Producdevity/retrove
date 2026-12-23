import {FakeVideo} from '../../../src/runtime/ios/avfoundation/fake-video.ts';

const VERTEX_WORDS = 6;
/** A 2D context that measures every character as half the font size and records what is drawn. */
function fakeText(canvas, log) {
  const context = {
    canvas, font: '',
    measureText: text => {
      const size = Number(/([\d.]+)px/.exec(context.font)[1]);
      return {width: text.length * size / 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: text.length * size / 2, actualBoundingBoxAscent: size * 0.7, actualBoundingBoxDescent: size * 0.2};
    },
    createImageData: (width, height) => ({width, height, data: new Uint8ClampedArray(width * height * 4)}),
    getImageData: (x, y, width, height) => ({width, height, data: new Uint8ClampedArray(width * height * 4).fill(255)}),
  };
  return new Proxy(context, {
    get: (target, name) => name in target ? target[name] : (...args) => { log.push([name, ...args]); },
    set: (target, name, value) => { target[name] = value; log.push([`${String(name)}=`, value]); return true; },
  });
}
/** What the shader for filters makes of white, the only color targets have here. */
function changedWhite({weights, added, power, lowest, steps, share, curveParts}, curves) {
  const clamp = value => Math.min(1, Math.max(0, value));
  const [red, green, blue, alpha] = added.map((value, row) => weights.slice(row * 4, row * 4 + 4).reduce((sum, part) => sum + part, value));
  const colors = [red, green, blue].map((value, channel) => {
    let changed = value + lowest;
    if (power !== 1) changed = Math.max(0, changed) ** (1 / power);
    if (curveParts) changed = curves[Math.round(clamp(changed) * curveParts) * 4 + channel];
    if (steps) changed = Math.floor(clamp(changed) * steps + 0.5) / steps;
    return clamp(1 + (changed - 1) * share) * clamp(alpha);
  });
  return [...colors, clamp(alpha)].map(value => Math.round(value * 255));
}
/** A WebGL 2 context that keeps the state each draw call saw. */
function fakeGl(frames) {
  const state = {textures: [null, null], unit: 0, framebuffer: null, blend: [], equation: [], scissor: undefined, clip: undefined, vertices: undefined, clearColor: [], pixels: {}, uniforms: {}};
  const target = () => state.framebuffer?.texture ?? 'canvas';
  const calls = {
    isContextLost: () => false, getExtension: () => ({loseContext: () => {}}), getProgramParameter: () => true, getUniformLocation: (_, name) => name, createShader: () => ({}), createProgram: () => ({}),
    createTexture: () => ({filter: {}}), createFramebuffer: () => ({}), createBuffer: () => ({}), createVertexArray: () => ({}),
    activeTexture: unit => { state.unit = Number(unit.at(-1)); },
    bindTexture: (_, texture) => { state.textures[state.unit] = texture; },
    pixelStorei: (name, value) => { state.pixels[name] = value; },
    texImage2D: (...args) => Object.assign(state.textures[state.unit], args.length === 6 ? {video: args[5], frame: args[5].currentTime} : {width: args[3], height: args[4], rgba: args[8], premultiply: state.pixels.UNPACK_PREMULTIPLY_ALPHA_WEBGL}),
    texStorage2D: (_, levels, format, width, height) => Object.assign(state.textures[state.unit], {width, height, target: true}),
    texParameteri: (_, name, value) => { state.textures[state.unit].filter[name] = value; },
    generateMipmap: () => { state.textures[state.unit].mipmapped = true; },
    deleteTexture: texture => { texture.deleted = true; },
    bindFramebuffer: (_, framebuffer) => { state.framebuffer = framebuffer; },
    framebufferTexture2D: (_, attachment, kind, texture) => { state.framebuffer.texture = texture; },
    enable: name => { if (name === 'SCISSOR_TEST') state.clip = true; }, disable: name => { if (name === 'SCISSOR_TEST') state.clip = false; },
    scissor: (...box) => { state.scissor = box; },
    blendFunc: (...factors) => { state.blend = factors; }, blendEquationSeparate: equation => { state.equation = equation; },
    clearColor: (...color) => { state.clearColor = color; },
    clear: () => frames.push({clear: state.clearColor, target: target(), scissor: state.clip ? state.scissor : undefined}),
    uniform2f: (name, x, y) => { state[name] = [x, y]; },
    uniform1f: (name, value) => { state.uniforms[name] = value; },
    uniform4fv: (name, values) => { state.uniforms[name] = [...values]; },
    uniformMatrix4fv: (name, transpose, values) => { state.uniforms[name] = [...values]; },
    drawArrays: () => {
      const {texture} = state.framebuffer, color = changedWhite(state.uniforms, state.textures[1].rgba);
      texture.rgba = Uint8Array.from({length: texture.width * texture.height * 4}, (_, at) => color[at % 4]);
      frames.push({pass: {...state.uniforms}, image: state.textures[0], target: texture});
    },
    bufferSubData: (_, offset, data, from, length) => { state.vertices = data.slice(from, from + length); },
    readPixels: (x, y, width, height, format, type, out) => { out.fill(255); frames.push({read: target()}); },
    drawElements: () => {
      const {vertices} = state, colors = new Uint8Array(vertices.buffer, vertices.byteOffset, vertices.byteLength), quads = [];
      for (let at = 0; at < vertices.length; at += 4 * VERTEX_WORDS) {
        const corners = Array.from({length: 4}, (_, corner) => [...vertices.subarray(at + corner * VERTEX_WORDS, at + corner * VERTEX_WORDS + 5)]);
        const color = [...colors.subarray((at + 5) * 4, (at + 6) * 4)].map(value => value / 255);
        const [x, y] = corners[2], [right, bottom] = corners[1];
        quads.push({corners, color, rect: [x, y, right - x, bottom - y], uv: [corners[2][3], corners[2][4], corners[1][3], corners[1][4]]});
      }
      const [image, mask] = state.textures;
      frames.push({quads, image, mask, blend: state.blend.join(' '), equation: state.equation, filter: {...image.filter}, target: target(), scissor: state.clip ? state.scissor : undefined, size: state.size});
    },
  };
  return new Proxy({}, {get: (_, name) => calls[name] ?? (/^[A-Z]/.test(name) ? name : () => ({}))});
}
/** A page whose canvases record what SpriteKit draws. */
export function fakePage() {
  const frames = [], text = [], canvases = [];
  const createElement = kind => {
    if (kind === 'video') return Object.assign(new FakeVideo(), {remove: () => {}, removeAttribute: () => {}, load: () => {}, canPlayType: () => 'maybe'});
    const canvas = Object.assign(new EventTarget(), {
      width: 300, height: 150, style: {}, isConnected: true, remove: () => {},
      getContext: kind => (canvas.context ??= kind === 'webgl2' ? fakeGl(frames) : fakeText(canvas, text)),
    });
    canvases.push(canvas);
    return canvas;
  };
  return {
    document: Object.assign(new EventTarget(), {createElement, hidden: false}), frames, text, canvases,
    clear: () => { frames.length = 0; text.length = 0; },
    draws: () => frames.filter(({quads}) => quads),
  };
}
