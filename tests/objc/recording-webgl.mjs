class Texture { pixels = new Uint8Array(0); parameters = new Map(); }
class Framebuffer { attached = null; }
const ENUMS = {TEXTURE_2D: 0x0de1, TEXTURE_BINDING_2D: 0x8069, ACTIVE_TEXTURE: 0x84e0, TEXTURE0: 0x84c0, MAX_TEXTURE_IMAGE_UNITS: 0x8872,
  UNPACK_ALIGNMENT: 0x0cf5, TEXTURE_MIN_FILTER: 0x2801, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803, LINEAR: 0x2601, CLAMP_TO_EDGE: 0x812f,
  FRAMEBUFFER: 0x8d40, FRAMEBUFFER_BINDING: 0x8ca6, COLOR_ATTACHMENT0: 0x8ce0, FRAMEBUFFER_COMPLETE: 0x8cd5, RGBA: 0x1908, UNSIGNED_BYTE: 0x1401};

/** A WebGL context that keeps texture contents and notes what each draw samples. Pass vi for the class globals. */
export function recordingWebGL(vi, version = 2) {
  vi.stubGlobal('WebGLTexture', Texture); vi.stubGlobal('WebGLFramebuffer', Framebuffer);
  const units = Array(8).fill(null), draws = [], uploads = [], deleted = [];
  let unit = 0, framebuffer = null, alignment = 4, colour = [0, 0, 0, 0];
  const upload = (width, height, format, type, data) => {
    if (alignment !== 1) throw new Error('rows are tightly packed');
    const pixels = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
    Object.assign(units[unit], {width, height, format, type, pixels}); uploads.push(units[unit]);
  };
  const gl = {...ENUMS, isContextLost: () => false, createTexture: () => new Texture(), createFramebuffer: () => new Framebuffer(),
    deleteTexture: texture => { deleted.push(texture); units.forEach((bound, i) => { if (bound === texture) units[i] = null; }); }, deleteFramebuffer: () => {},
    bindTexture: (_, texture) => { units[unit] = texture; }, activeTexture: name => { unit = name - ENUMS.TEXTURE0; },
    bindFramebuffer: (_, next) => { framebuffer = next; }, framebufferTexture2D: (...a) => { framebuffer.attached = a[3]; },
    checkFramebufferStatus: () => ENUMS.FRAMEBUFFER_COMPLETE, pixelStorei: (_, value) => { alignment = value; },
    texParameteri: (_, name, value) => units[unit].parameters.set(name, value),
    texImage2D: (_t, _l, internal, width, height, _b, format, type, data) => { units[unit].internal = internal; upload(width, height, format, type, data); },
    texSubImage2D: (_t, _l, _x, _y, width, height, format, type, data) => upload(width, height, format, type, data),
    clearColor: (...values) => { colour = values.map(value => value * 255); },
    clear: () => framebuffer?.attached?.pixels.forEach((_, i, pixels) => { pixels[i] = colour[i % 4]; }),
    readPixels: (_x, _y, _w, _h, _f, _t, data) => data.set(framebuffer.attached.pixels),
    drawArrays: () => draws.push(units.map(texture => texture && [...texture.pixels])),
    getParameter: name => ({[ENUMS.TEXTURE_BINDING_2D]: units[unit], [ENUMS.ACTIVE_TEXTURE]: ENUMS.TEXTURE0 + unit,
      [ENUMS.MAX_TEXTURE_IMAGE_UNITS]: units.length, [ENUMS.FRAMEBUFFER_BINDING]: framebuffer})[name],
    ...(version === 2 ? {blitFramebuffer: () => {}} : {})};
  return {gl, units, draws, uploads, deleted, alignment: () => alignment};
}
