import {canvas} from '../objc/touch-app.mjs';

const ENUMS = {RENDERBUFFER: 0x8d41, FRAMEBUFFER: 0x8d40, READ_FRAMEBUFFER: 0x8ca8, DRAW_FRAMEBUFFER: 0x8ca9, COLOR_ATTACHMENT0: 0x8ce0,
  FRAMEBUFFER_COMPLETE: 0x8cd5, RENDERBUFFER_WIDTH: 0x8d42, RENDERBUFFER_HEIGHT: 0x8d43, COLOR_BUFFER_BIT: 0x4000,
  RENDERBUFFER_BINDING: 0x8ca7, FRAMEBUFFER_BINDING: 0x8ca6};
const KINDS = ['Renderbuffer', 'Framebuffer', 'Texture', 'Buffer', 'Program', 'Shader', 'VertexArray'];

/** A WebGL context that keeps the size of the bound renderbuffer and counts clears. Pass vi for the class globals. */
export function countingWebGL(vi) {
  const counts = {clears: 0}, screen = Object.assign(canvas(), {width: 320, height: 480}), makers = {};
  for (const kind of KINDS) {
    const Type = class {};
    vi.stubGlobal(kind === 'VertexArray' ? 'WebGLVertexArrayObject' : `WebGL${kind}`, Type);
    makers[`create${kind}`] = () => new Type();
  }
  let renderbuffer = null, framebuffer = null;
  const known = {
    canvas: screen, drawingBufferWidth: 320, drawingBufferHeight: 480, ...ENUMS, ...makers,
    getError: () => 0, isContextLost: () => false, getExtension: () => null, getSupportedExtensions: () => [],
    getContextAttributes: () => ({}),
    bindRenderbuffer: (_, next) => { renderbuffer = next; }, bindFramebuffer: (_, next) => { framebuffer = next; },
    renderbufferStorage: (_target, _format, width, height) => Object.assign(renderbuffer, {width, height}),
    getRenderbufferParameter: (_, name) => (name === ENUMS.RENDERBUFFER_WIDTH ? renderbuffer.width : renderbuffer.height),
    checkFramebufferStatus: () => ENUMS.FRAMEBUFFER_COMPLETE,
    clear: () => { counts.clears++; },
    getShaderParameter: () => true, getProgramParameter: () => true,
    getParameter: name => ({[ENUMS.RENDERBUFFER_BINDING]: renderbuffer, [ENUMS.FRAMEBUFFER_BINDING]: framebuffer})[name] ?? null,
  };
  const gl = new Proxy(known, {get: (own, name) => {
    if (name in own || typeof name !== 'string') return own[name];
    return /^[A-Z0-9_]+$/.test(name) ? 0 : () => undefined;
  }});
  return {gl, counts};
}
