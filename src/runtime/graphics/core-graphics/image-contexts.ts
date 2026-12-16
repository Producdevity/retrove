import { createRaster } from "./bitmap-context";
import { createQuartzImage } from "./quartz-images";
import type { QuartzObjects } from "./quartz-objects";

export interface ImageContexts {
  /** Makes a new drawing surface current, sized in points. */
  begin(width: number, height: number, scale: number, opaque?: boolean): void;
  end(): Promise<void>;
  /** A new CGImage the caller owns with what the current surface shows, and its scale. */
  capture(): { image: number; scale: number } | undefined;
}

/** The drawing surfaces behind UIGraphicsBeginImageContext, whose origin is the top left. */
export function imageContexts(objects: QuartzObjects): ImageContexts {
  const current = () => {
    const context = objects.context(objects.current());
    return context?.imageScale === undefined
      ? undefined
      : { canvas: context.canvas, scale: context.imageScale };
  };
  return {
    begin(width, height, scale, opaque = false) {
      const columns = Math.ceil(width * scale),
        rows = Math.ceil(height * scale);
      if (!(columns > 0) || !(rows > 0)) return;
      const canvas = createRaster(columns, rows);
      if (opaque) canvas.fillRect(0, 0, columns, rows);
      canvas.setTransform(scale, 0, 0, scale, 0, 0);
      const pointer = objects.add({
        kind: "context",
        canvas,
        saves: 0,
        antialias: true,
        bounds: null,
        imageScale: scale,
      });
      if (pointer) objects.push(pointer);
    },
    async end() {
      const pointer = objects.current();
      if (!current()) return;
      objects.pop();
      await objects.release(pointer);
    },
    capture() {
      const context = current();
      if (!context) return undefined;
      const { canvas, scale } = context;
      const { width, height } = canvas.canvas;
      const { data } = canvas.getImageData(0, 0, width, height);
      return { image: createQuartzImage(objects, width, height, data), scale };
    },
  };
}
