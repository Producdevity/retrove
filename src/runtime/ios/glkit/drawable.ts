import { ColorFormat, DepthFormat, StencilFormat } from "./constants";
import { GlEnum } from "./gl-constants";
import type { Gl } from "./gl";

/** The GL objects behind a GLKView's drawable. */
export interface DrawableObjects {
  readonly framebuffer: number;
  readonly color: number;
  readonly depthStencil: number;
  width: number;
  height: number;
}
export interface DrawableFormats {
  readonly depth: number;
  readonly stencil: number;
}
/** The renderbuffer storage format holding the requested depth and stencil, or undefined for neither. */
export function depthStencilStorage({ depth, stencil }: DrawableFormats): number | undefined {
  if (depth !== DepthFormat.None && stencil !== StencilFormat.None) return GlEnum.Depth24Stencil8;
  if (depth === DepthFormat.Depth16) return GlEnum.Depth16;
  if (depth === DepthFormat.Depth24) return GlEnum.Depth24;
  return stencil === StencilFormat.None ? undefined : GlEnum.StencilIndex8;
}
/** The drawable layer's color format name as CAEAGLLayer's drawableProperties spell it. */
export const layerColorFormat = (format: number): string =>
  format === ColorFormat.RGB565 ? "RGB565" : "RGBA8";

async function attachDepthStencil(
  gl: Gl,
  formats: DrawableFormats,
  width: number,
  height: number,
): Promise<number> {
  const storage = depthStencilStorage(formats);
  if (storage === undefined) return 0;
  const renderbuffer = await gl.generate("Renderbuffers");
  await gl.call("BindRenderbuffer", GlEnum.Renderbuffer, renderbuffer);
  await gl.call("RenderbufferStorage", GlEnum.Renderbuffer, storage, width, height);
  const hasDepth = formats.depth !== DepthFormat.None,
    hasStencil = formats.stencil !== StencilFormat.None;
  if (hasDepth)
    await gl.call(
      "FramebufferRenderbuffer",
      GlEnum.Framebuffer,
      GlEnum.DepthAttachment,
      GlEnum.Renderbuffer,
      renderbuffer,
    );
  if (hasStencil)
    await gl.call(
      "FramebufferRenderbuffer",
      GlEnum.Framebuffer,
      GlEnum.StencilAttachment,
      GlEnum.Renderbuffer,
      renderbuffer,
    );
  return renderbuffer;
}
/**
 * A framebuffer whose color renderbuffer takes its storage from the layer through `allocate`
 * (which sends renderbufferStorage:fromDrawable:); undefined when the layer has no size.
 */
export async function createDrawable(
  gl: Gl,
  formats: DrawableFormats,
  allocate: () => Promise<boolean>,
): Promise<DrawableObjects | undefined> {
  const previousFramebuffer = await gl.integer(GlEnum.FramebufferBinding),
    previousRenderbuffer = await gl.integer(GlEnum.RenderbufferBinding);
  const framebuffer = await gl.generate("Framebuffers"),
    color = await gl.generate("Renderbuffers");
  await gl.call("BindFramebuffer", GlEnum.Framebuffer, framebuffer);
  await gl.call("BindRenderbuffer", GlEnum.Renderbuffer, color);
  if (!(await allocate())) {
    await gl.call("BindFramebuffer", GlEnum.Framebuffer, previousFramebuffer);
    await gl.call("BindRenderbuffer", GlEnum.Renderbuffer, previousRenderbuffer);
    await gl.remove("Framebuffers", framebuffer);
    await gl.remove("Renderbuffers", color);
    return undefined;
  }
  await gl.call(
    "FramebufferRenderbuffer",
    GlEnum.Framebuffer,
    GlEnum.ColorAttachment0,
    GlEnum.Renderbuffer,
    color,
  );
  const width = await gl.renderbufferParameter(GlEnum.RenderbufferWidth),
    height = await gl.renderbufferParameter(GlEnum.RenderbufferHeight);
  const depthStencil = await attachDepthStencil(gl, formats, width, height);
  await gl.call("BindRenderbuffer", GlEnum.Renderbuffer, color);
  return { framebuffer, color, depthStencil, width, height };
}
/** Deletes the objects; the context they belong to must be current. */
export async function destroyDrawable(gl: Gl, objects: DrawableObjects): Promise<void> {
  const bound = await gl.integer(GlEnum.FramebufferBinding);
  if (bound === objects.framebuffer) await gl.call("BindFramebuffer", GlEnum.Framebuffer, 0);
  await gl.remove("Framebuffers", objects.framebuffer);
  await gl.remove("Renderbuffers", objects.color);
  await gl.remove("Renderbuffers", objects.depthStencil);
}
