import { RenderingAPI } from "../fixed-function/host";
import { hasBlit, numberParameter, type GraphicsContext } from "../gl-parameters";
import { PVRTC_LAYOUTS } from "../pvrtc";
import { Gles } from "./constants";
import { extensionNames } from "./extensions";
import { PALETTE_FORMATS } from "./palette-textures";

/** What the PowerVR SGX 543 of the emulated iPhone 5 reports. */
const VENDOR = "Imagination Technologies";
const RENDERER = "PowerVR SGX 543";
const DRIVER = "IMGSGX543";

/** glGetString for a rendering API; undefined for a name it does not know. */
export function deviceString(gl: GraphicsContext, api: number, name: number): string | undefined {
  const modern = api !== RenderingAPI.OpenGLES1;
  switch (name) {
    case Gles.Vendor:
      return VENDOR;
    case Gles.Renderer:
      return RENDERER;
    case Gles.Version:
      return `${modern ? "OpenGL ES 2.0" : "OpenGL ES-CM 1.1"} ${DRIVER}`;
    case Gles.ShadingLanguageVersion:
      return modern ? "OpenGL ES GLSL ES 1.00" : undefined;
    case Gles.Extensions:
      return extensionNames(gl, api).join(" ");
    default:
      return undefined;
  }
}

const Limit = {
  TextureSize: 0x0d33,
  CubeMapSize: 0x851c,
  RenderbufferSize: 0x84e8,
  VertexAttributes: 0x8869,
  VertexUniforms: 0x8dfb,
  FragmentUniforms: 0x8dfd,
  Varyings: 0x8dfc,
  TextureUnits: 0x8872,
  CombinedTextureUnits: 0x8b4d,
  VertexTextureUnits: 0x8b4c,
  Samples: Gles.MaxSamplesApple,
} as const;
const Device = {
  TextureSize: 4096,
  Attributes: 16,
  VertexUniforms: 128,
  FragmentUniforms: 64,
  Varyings: 8,
  TextureUnits: 8,
  Samples: 4,
} as const;
/** Apple's limits for the SGX 543; a browser that offers less answers for itself. */
const LIMITS: ReadonlyMap<number, number> = new Map([
  [Limit.TextureSize, Device.TextureSize],
  [Limit.CubeMapSize, Device.TextureSize],
  [Limit.RenderbufferSize, Device.TextureSize],
  [Limit.VertexAttributes, Device.Attributes],
  [Limit.VertexUniforms, Device.VertexUniforms],
  [Limit.FragmentUniforms, Device.FragmentUniforms],
  [Limit.Varyings, Device.Varyings],
  [Limit.TextureUnits, Device.TextureUnits],
  [Limit.CombinedTextureUnits, Device.TextureUnits],
  [Limit.VertexTextureUnits, Device.TextureUnits],
  [Limit.Samples, Device.Samples],
]);
const Shaders = { Compiler: 0x8dfa, BinaryFormats: 0x8df8, NumBinaryFormats: 0x8df9 } as const;

/** A constant of the emulated device, or undefined for a parameter that is state. */
export function deviceParameter(
  gl: GraphicsContext,
  api: number,
  name: number,
): number | readonly number[] | undefined {
  const limit = LIMITS.get(name);
  if (limit !== undefined) {
    if (name === Limit.Samples && !hasBlit(gl)) return 0;
    return Math.min(limit, numberParameter(gl, name));
  }
  switch (name) {
    case Gles.NumCompressedTextureFormats:
      return compressedFormats(api).length;
    case Gles.CompressedTextureFormats:
      return compressedFormats(api);
    case Shaders.Compiler:
      return 1;
    case Shaders.NumBinaryFormats:
      return 0;
    case Shaders.BinaryFormats:
      return [];
    default:
      return undefined;
  }
}
function compressedFormats(api: number): readonly number[] {
  const formats = [...PVRTC_LAYOUTS.keys()];
  return api === RenderingAPI.OpenGLES1 ? [...formats, ...PALETTE_FORMATS] : formats;
}
