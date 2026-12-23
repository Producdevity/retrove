import { hasBlit } from "../gl-parameters";
import { words9, type Words9 } from "./arguments";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { sourceBuffer, uploadBuffer, type PixelArray } from "./data";
import { floatTargetsSupported } from "./extensions";
import { pixels, swapRedBlue } from "./pixels";
import {
  expandChroma,
  expandToRgba,
  isHalfFloat,
  pixelPlan,
  storedPlan,
  type PixelPlan,
} from "./texture-formats";
import type { TextureRecord } from "./texture-state";
import { TEXEL_BYTES } from "../gpu-memory";

const HEX_RADIX = 16;
interface Texels {
  readonly size: readonly [number, number];
  readonly format: number;
  readonly type: number;
  readonly pointer: number;
}

/** The guest's texels in the layout that `plan` tells the driver to expect. */
function convertTexels(host: GlesContext, texels: Texels, plan: PixelPlan): PixelArray | null {
  const { size, format, type, pointer } = texels,
    { unpackAlign } = host;
  if (!pointer) return null;
  const read = plan.convert === "swap" ? sourceBuffer : uploadBuffer,
    data = pixels(host, size, format, type, unpackAlign, pointer, read);
  switch (plan.convert) {
    case "swap":
      swapRedBlue(data, ...size, unpackAlign);
      return data;
    case "expand":
      return expandToRgba(data, size, format, unpackAlign);
    case "chroma":
      return expandChroma(data, size, type, unpackAlign);
    default:
      return data;
  }
}

export function planFor(
  host: GlesContext,
  record: TextureRecord,
  format: number,
  type: number,
): PixelPlan | undefined {
  const gl = host.gl();
  if (isHalfFloat(type)) floatTargetsSupported(gl);
  const plan =
    record.immutableLevels && hasBlit(gl)
      ? storedPlan(gl, format, type)
      : pixelPlan(gl, format, type);
  if (plan) return plan;
  host.setError(Gles.InvalidEnum);
  host.diagnostic?.("warn", "graphics", "Texture format is not supported", {
    format: format.toString(HEX_RADIX),
    type: type.toString(HEX_RADIX),
  });
  return undefined;
}

/** Formats whose pixels the guest may store as a plain RGB or RGBA texture. */
const PIXEL_ONLY_FORMATS: ReadonlySet<number> = new Set([Gles.Bgra, Gles.Rgb422]);

function image(host: GlesContext, words: Words9): void {
  const [target, level, internal, width, height, border, format, type, pointer] = words;
  const record = host.textures.bound(target);
  if (record.immutableLevels) return host.setError(Gles.InvalidOperation);
  const plan = planFor(host, record, format, type);
  if (!plan) return;
  const data = convertTexels(host, { size: [width, height], format, type, pointer }, plan);
  // A mismatch between the two formats is the driver's to report.
  const matching = internal === format || PIXEL_ONLY_FORMATS.has(format);
  host.textures.ensureObject(target);
  host
    .gl()
    .texImage2D(
      target,
      level,
      matching ? plan.internal : internal,
      width,
      height,
      border,
      plan.format,
      plan.type,
      data,
    );
  host.textures.specified(target, level, width, height, internal);
  host.textures.baseChanged(target, level);
  host.textureLevel(target, level, width * height * TEXEL_BYTES);
}

function subImage(host: GlesContext, words: Words9): void {
  const [target, level, x, y, width, height, format, type, pointer] = words;
  const plan = planFor(host, host.textures.bound(target), format, type);
  if (!plan) return;
  const data = convertTexels(host, { size: [width, height], format, type, pointer }, plan);
  host.gl().texSubImage2D(target, level, x, y, width, height, plan.format, plan.type, data);
  host.textures.baseChanged(target, level);
}

/** glTexImage2D and glTexSubImage2D. */
export function installTextureUploads(host: GlesContext): void {
  host.bind("TexImage2D", (a) => image(host, words9(a)));
  host.bind("TexSubImage2D", (a) => subImage(host, words9(a)));
}
