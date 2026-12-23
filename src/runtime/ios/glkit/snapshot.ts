import { GlEnum } from "./gl-constants";
import type { GlkHost } from "./host";
import type { ViewDisplay } from "./view-display";
import type { DrawableObjects } from "./drawable";

const PIXEL_BYTES = 4;
const ALPHA_OFFSET = 3;
const OPAQUE = 255;

/** OpenGL ES rows go from the bottom up; an image's go from the top down. */
export function imageRows(pixels: Uint8Array, width: number, opaque: boolean): Uint8Array {
  const rowBytes = width * PIXEL_BYTES,
    result = new Uint8Array(pixels.length);
  for (let from = 0, to = pixels.length - rowBytes; to >= 0; from += rowBytes, to -= rowBytes)
    result.set(pixels.subarray(from, from + rowBytes), to);
  if (opaque)
    for (let at = ALPHA_OFFSET; at < result.length; at += PIXEL_BYTES) result[at] = OPAQUE;
  return result;
}

function readDrawable(host: GlkHost, { width, height }: DrawableObjects): Promise<Uint8Array> {
  const bytes = width * height * PIXEL_BYTES;
  return host.gl.scratch(bytes, async (pointer) => {
    await host.gl.call(
      "ReadPixels",
      0,
      0,
      width,
      height,
      GlEnum.Rgba,
      GlEnum.UnsignedByte,
      pointer,
    );
    return host.core.memory.bytes(pointer, bytes).slice();
  });
}

/** -[GLKView snapshot]: draws the view and gives its pixels as a UIImage. */
export function installSnapshot(host: GlkHost, className: string, display: ViewDisplay): void {
  host.method(className, false, "snapshot", async (self) => {
    const state = display.stateOf(self),
      graphics = host.core.ownership.coreGraphics;
    let pixels: Uint8Array | undefined;
    await display.draw(self, state, async (drawable) => {
      pixels = await readDrawable(host, drawable);
    });
    if (!pixels || !state.drawable || !graphics) return 0;
    const { width, height } = state.drawable;
    const opaque = await host.boolean(await host.object(self, "layer"), "isOpaque");
    const picture = graphics.createImage(width, height, imageRows(pixels, width, opaque));
    const scale = Number(await host.send(self, "contentScaleFactor"));
    const image = await host.object(
      host.classNamed("UIImage"),
      "imageWithCGImage:scale:orientation:",
      [picture, scale, 0],
    );
    await host.release(picture);
    return image;
  });
}
