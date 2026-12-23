import { WORD_BYTES } from "../../ios/abi/scalars";
import { read32, write32 } from "../../memory/guest-memory";
import { hasBlit, objectParameter, type GraphicsContext } from "../gl-parameters";
import { signed, words3, words4, words5 } from "./arguments";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { numeric } from "./data";
import { floatTargetsSupported } from "./extensions";

function hasMultisample(gl: GraphicsContext): gl is WebGL2RenderingContext {
  return (
    "renderbufferStorageMultisample" in gl &&
    typeof gl.renderbufferStorageMultisample === "function"
  );
}

function resolveMultisample(host: GlesContext): void {
  const g = host.gl();
  if (!hasBlit(g) || !g.getParameter(g.READ_FRAMEBUFFER_BINDING)) {
    host.setError(Gles.InvalidOperation);
    return;
  }
  const type: unknown = g.getFramebufferAttachmentParameter(
    g.READ_FRAMEBUFFER,
    g.COLOR_ATTACHMENT0,
    g.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE,
  );
  if (type !== g.RENDERBUFFER) {
    host.setError(Gles.InvalidOperation);
    return;
  }
  const name: unknown = g.getFramebufferAttachmentParameter(
    g.READ_FRAMEBUFFER,
    g.COLOR_ATTACHMENT0,
    g.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME,
  );
  const renderbuffer = name instanceof WebGLRenderbuffer ? name : null;
  const previous = objectParameter(g, g.RENDERBUFFER_BINDING, WebGLRenderbuffer);
  const scissor = g.isEnabled(g.SCISSOR_TEST);
  try {
    g.bindRenderbuffer(g.RENDERBUFFER, renderbuffer);
    const width = numeric(g.getRenderbufferParameter(g.RENDERBUFFER, g.RENDERBUFFER_WIDTH));
    const height = numeric(g.getRenderbufferParameter(g.RENDERBUFFER, g.RENDERBUFFER_HEIGHT));
    if (scissor) g.disable(g.SCISSOR_TEST);
    g.blitFramebuffer(0, 0, width, height, 0, 0, width, height, g.COLOR_BUFFER_BIT, g.NEAREST);
  } finally {
    if (scissor) g.enable(g.SCISSOR_TEST);
    g.bindRenderbuffer(g.RENDERBUFFER, previous);
  }
}

const Framebuffer = 0x8d40;
const Depth = { Component16: 0x81a5, Component24: 0x81a6, Component32: 0x81a7 } as const;
const HalfFloat = { Rgba: 0x881a, Rgb: 0x881b, R: 0x822d, Rg: 0x822f } as const;
const HALF_FLOATS: ReadonlySet<number> = new Set(Object.values(HalfFloat));
const Packed = { Depth24Stencil8: 0x88f0, DepthStencil: 0x84f9 } as const;

/** OES_depth24, OES_depth32, OES_packed_depth_stencil and half-float formats as the context spells them. */
function storageFormat(gl: GraphicsContext, format: number): number {
  const sized = hasBlit(gl);
  if (HALF_FLOATS.has(format)) {
    floatTargetsSupported(gl);
    return format === HalfFloat.Rgb ? HalfFloat.Rgba : format;
  }
  if (format === Packed.Depth24Stencil8) return sized ? format : Packed.DepthStencil;
  if (format === Depth.Component24 || format === Depth.Component32)
    return sized ? Depth.Component24 : Depth.Component16;
  return format;
}
const DefaultAttachment = { Color: 0x1800, Depth: 0x1801, Stencil: 0x1802 } as const;
const ObjectAttachment = { Color0: 0x8ce0, Depth: 0x8d00, Stencil: 0x8d20 } as const;
const DEFAULT_ATTACHMENTS: ReadonlySet<number> = new Set(Object.values(DefaultAttachment));
const FRAMEBUFFER_ATTACHMENTS: ReadonlySet<number> = new Set(Object.values(ObjectAttachment));

/** EXT_discard_framebuffer: the contents become undefined, which keeping them satisfies. */
function installDiscard(host: GlesContext): void {
  host.bind("DiscardFramebufferEXT", (a) => {
    const [target, count, pointer] = words3(a);
    if (target !== Framebuffer) return host.setError(Gles.InvalidEnum);
    if (signed(count) < 0) return host.setError(Gles.InvalidValue);
    const bound = host.bound(Gles.FramebufferBinding) !== 0;
    for (let index = 0; index < signed(count); index++) {
      const attachment = read32(host.cpu, pointer + index * WORD_BYTES);
      if (!(bound ? FRAMEBUFFER_ATTACHMENTS : DEFAULT_ATTACHMENTS).has(attachment))
        return host.setError(Gles.InvalidEnum);
    }
    return undefined;
  });
}

/** Framebuffer attachments, renderbuffer storage and the multisample resolve. */
export function installFramebuffers(host: GlesContext): void {
  installDiscard(host);
  host.bind("FramebufferRenderbuffer", (a) => {
    const [target, attachment, renderbufferTarget, handle] = words4(a);
    host
      .gl()
      .framebufferRenderbuffer(
        target,
        attachment,
        renderbufferTarget,
        host.handles.getRenderbuffer(handle),
      );
  });
  host.bind("FramebufferTexture2D", (a) => {
    const [target, attachment, textureTarget, handle, level] = words5(a);
    host
      .gl()
      .framebufferTexture2D(
        target,
        attachment,
        textureTarget,
        host.handles.getTexture(handle),
        level,
      );
    host.images.attached(handle);
  });
  host.bind("RenderbufferStorage", (a) => {
    const [target, format, width, height] = words4(a);
    host.gl().renderbufferStorage(target, storageFormat(host.gl(), format), width, height);
    host.renderbufferStorage(width, height);
  });
  host.bind("RenderbufferStorageMultisampleAPPLE", (a) => {
    const gl = host.gl();
    if (!hasMultisample(gl)) {
      host.setError(Gles.InvalidOperation);
      return;
    }
    const [target, samples, format, width, height] = words5(a);
    gl.renderbufferStorageMultisample(target, samples, storageFormat(gl, format), width, height);
    host.renderbufferStorage(width, height, samples);
  });
  host.bind("ResolveMultisampleFramebufferAPPLE", () => resolveMultisample(host));
  host.bind("GetRenderbufferParameteriv", (a) => {
    const [target, name, pointer] = words3(a);
    write32(host.cpu, pointer, numeric(host.gl().getRenderbufferParameter(target, name)));
  });
  host.bind("GetFramebufferAttachmentParameteriv", (a) => {
    const [target, attachment, name, pointer] = words4(a);
    const result: unknown = host.gl().getFramebufferAttachmentParameter(target, attachment, name);
    write32(
      host.cpu,
      pointer,
      typeof result === "object" ? host.handles.any(result) : numeric(result),
    );
  });
}
