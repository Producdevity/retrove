import { hasBlit, objectParameter } from "../gl-parameters";
import { TEXEL_BYTES } from "../gpu-memory";
import { PVRTC_LAYOUTS } from "../pvrtc";
import { signed, words4, words5 } from "./arguments";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { Sized, STORAGE_FORMATS } from "./texture-formats";
import { planFor } from "./texture-uploads";
import {
  CUBE_FACES,
  levelCount,
  mipSize,
  TextureTarget,
  type TextureRecord,
} from "./texture-state";

/** Sized formats that WebGL 2 stores under the same name although their uploads are unsized. */
const SHARED_FORMATS: ReadonlySet<number> = new Set([
  Sized.Rgb565,
  Sized.Rgba4,
  Sized.Rgb5A1,
  Sized.Rgb8,
  Sized.Rgba8,
]);
const powerOfTwo = (value: number): boolean => (value & (value - 1)) === 0;

/** The unsized format of texels in a storage format; PVRTC is stored as its decoded texels. */
function texelsOf(format: number): { readonly format: number; readonly type: number } | undefined {
  const pvrtc = PVRTC_LAYOUTS.get(format);
  if (pvrtc) return { format: pvrtc.srgb ? Gles.SrgbAlpha : Gles.Rgba, type: Gles.UnsignedByte };
  return STORAGE_FORMATS.get(format);
}

function storageError(
  record: TextureRecord,
  name: number,
  [levels, width, height]: readonly [number, number, number],
): number {
  if (levels < 1 || width < 1 || height < 1) return Gles.InvalidValue;
  if (!name || record.immutableLevels || levels > levelCount(width, height))
    return Gles.InvalidOperation;
  return levels !== 1 && !(powerOfTwo(width) && powerOfTwo(height)) ? Gles.InvalidOperation : 0;
}

function storage(host: GlesContext, words: readonly [number, number, number, number, number]) {
  const [target, levels, format, width, height] = words;
  if (target !== TextureTarget.TwoD && target !== TextureTarget.CubeMap)
    return host.setError(Gles.InvalidEnum);
  const texels = texelsOf(format),
    gl = host.gl();
  if (!hasBlit(gl)) return host.setError(Gles.InvalidOperation);
  if (!texels) return host.setError(Gles.InvalidEnum);
  const record = host.textures.bound(target),
    size = [signed(levels), signed(width), signed(height)] as const,
    error = storageError(record, host.textures.name(target), size);
  if (error) return host.setError(error);
  record.immutableLevels = levels;
  const plan = planFor(host, record, texels.format, texels.type);
  if (!plan) {
    record.immutableLevels = 0;
    return undefined;
  }
  const faces = target === TextureTarget.CubeMap ? CUBE_FACES : [target];
  const unsized = plan.internal === plan.format,
    internal = !unsized ? plan.internal : SHARED_FORMATS.has(format) ? format : Sized.Rgba8;
  gl.texStorage2D(target, levels, internal, width, height);
  for (const face of faces)
    for (let level = 0; level < levels; level++) {
      const w = mipSize(width, level),
        h = mipSize(height, level);
      host.textures.specified(face, level, w, h, texels.format);
      host.textureLevel(face, level, w * h * TEXEL_BYTES);
    }
  record.storage = format;
  return undefined;
}

/** The destination level with the size of a source level, or -1. */
function matchingLevel(source: TextureRecord, base: number, destination: TextureRecord): number {
  for (let level = 0; level < destination.immutableLevels; level++)
    if (
      mipSize(destination.width, level) === mipSize(source.width, base) &&
      mipSize(destination.height, level) === mipSize(source.height, base)
    )
      return level;
  return -1;
}

interface Level {
  readonly target: number;
  readonly object: WebGLTexture;
  readonly level: number;
}
/** What a framebuffer holds of a texture: its attachment and the buffers to copy. */
interface Contents {
  readonly attachment: number;
  readonly buffers: number;
}
function contentsOf(gl: WebGL2RenderingContext, format: number): Contents {
  if (format === Gles.DepthComponent)
    return { attachment: gl.DEPTH_ATTACHMENT, buffers: gl.DEPTH_BUFFER_BIT };
  if (format === Gles.DepthStencil)
    return {
      attachment: gl.DEPTH_STENCIL_ATTACHMENT,
      buffers: gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT,
    };
  return { attachment: gl.COLOR_ATTACHMENT0, buffers: gl.COLOR_BUFFER_BIT };
}
/** Copies one level between the bound framebuffers; false when the format cannot be attached. */
function copyLevel(
  gl: WebGL2RenderingContext,
  [source, destination]: readonly [Level, Level],
  { attachment, buffers }: Contents,
  [width, height]: readonly [number, number],
): boolean {
  for (const [framebuffer, { target, object, level }] of [
    [gl.READ_FRAMEBUFFER, source],
    [gl.DRAW_FRAMEBUFFER, destination],
  ] as const) {
    gl.framebufferTexture2D(framebuffer, attachment, target, object, level);
    if (gl.checkFramebufferStatus(framebuffer) !== gl.FRAMEBUFFER_COMPLETE) return false;
  }
  const area = [0, 0, width, height] as const;
  gl.blitFramebuffer(...area, ...area, buffers, gl.NEAREST);
  return true;
}

function copyLevels(host: GlesContext, words: readonly [number, number, number, number]) {
  const [destinationName, sourceName, baseWord, countWord] = words,
    base = signed(baseWord),
    count = signed(countWord),
    gl = host.gl();
  if (!destinationName || !sourceName) return host.setError(Gles.InvalidValue);
  const source = host.textures.find(sourceName),
    destination = host.textures.find(destinationName);
  if (!source?.immutableLevels || !destination?.immutableLevels || !hasBlit(gl))
    return host.setError(Gles.InvalidOperation);
  if (base < 0 || count < 1 || base + count > source.immutableLevels)
    return host.setError(Gles.InvalidValue);
  const first = matchingLevel(source, base, destination);
  if (
    source.storage !== destination.storage ||
    source.target !== destination.target ||
    first < 0 ||
    first + count > destination.immutableLevels
  )
    return host.setError(Gles.InvalidOperation);
  const from = host.handles.getTexture(sourceName),
    to = host.handles.getTexture(destinationName);
  if (!from || !to) return host.setError(Gles.InvalidOperation);
  // Without these, WebGL cannot attach floating-point textures to the framebuffer that copies.
  gl.getExtension("EXT_color_buffer_float");
  gl.getExtension("EXT_color_buffer_half_float");
  const contents = contentsOf(gl, source.format),
    faces = source.target === TextureTarget.CubeMap ? CUBE_FACES : [source.target];
  withCopyState(gl, () => {
    for (const target of faces)
      for (let index = 0; index < count; index++) {
        const level = base + index,
          levels = [
            { target, object: from, level },
            { target, object: to, level: first + index },
          ] as const,
          size = [mipSize(source.width, level), mipSize(source.height, level)] as const;
        if (!copyLevel(gl, levels, contents, size)) return host.setError(Gles.InvalidOperation);
      }
    return undefined;
  });
  return undefined;
}

/** Runs `copy` with framebuffers of its own, then restores what the guest had bound. */
function withCopyState(gl: WebGL2RenderingContext, copy: () => void): void {
  const read = objectParameter(gl, gl.READ_FRAMEBUFFER_BINDING, WebGLFramebuffer),
    draw = objectParameter(gl, gl.DRAW_FRAMEBUFFER_BINDING, WebGLFramebuffer),
    scissor = gl.isEnabled(gl.SCISSOR_TEST),
    source = gl.createFramebuffer(),
    destination = gl.createFramebuffer();
  try {
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, source);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, destination);
    copy();
  } finally {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
    if (scissor) gl.enable(gl.SCISSOR_TEST);
    gl.deleteFramebuffer(source);
    gl.deleteFramebuffer(destination);
  }
}

/** EXT_texture_storage and APPLE_copy_texture_levels. */
export function installTextureStorage(host: GlesContext): void {
  host.bind("TexStorage2DEXT", (a) => storage(host, words5(a)));
  host.bind("CopyTextureLevelsAPPLE", (a) => copyLevels(host, words4(a)));
}
