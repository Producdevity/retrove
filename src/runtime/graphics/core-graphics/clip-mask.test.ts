import { describe, expect, test } from "vite-plus/test";
import { floatBits } from "../../ios/abi/scalars";
import { clipMaskImports, maskRects } from "./clip-mask";
import { FakeCanvas, installPath2D, quartzKit, raster } from "./quartz-test-kit";
import { createQuartzImage, quartzPixels } from "./quartz-images";
import { contextObject } from "./quartz-objects";

const f = floatBits;
const SHOWN = 0;
const HIDDEN = 255;

/** A gray image whose rows are given as strings of "#" (shown) and "." (hidden). */
function grayMask(rows: readonly string[]) {
  const kit = quartzKit();
  const width = rows[0]?.length ?? 0;
  const rgba = rows.flatMap((row) =>
    Array.from(row).flatMap((cell) => {
      const gray = cell === "#" ? SHOWN : HIDDEN;
      return [gray, gray, gray, 255];
    }),
  );
  const pointer = createQuartzImage(kit.objects, width, rows.length, rgba);
  const image = quartzPixels(kit.objects, pointer);
  if (!image) throw new Error("no image");
  return { kit, pointer, image };
}

describe("mask rectangles", () => {
  test("runs of shown pixels become rectangles with row 0 at the top", () => {
    const { image } = grayMask(["##..", "....", ".##."]);
    expect(maskRects(image, [10, 20, 8, 6])).toEqual([
      [10, 24, 4, 2],
      [12, 20, 4, 2],
    ]);
  });

  test("a negative size is normalised and a fully hidden mask has no rectangles", () => {
    const { image } = grayMask(["#", "."]);
    expect(maskRects(image, [4, 4, -2, -2])).toEqual([[2, 3, 2, 1]]);
    expect(maskRects(grayMask(["..", ".."]).image, [0, 0, 4, 4])).toEqual([]);
  });
});

describe("CGContextClipToMask and CGContextResetClip", () => {
  test("clips to the shown cells and narrows the clip box", () => {
    installPath2D();
    const { kit, pointer } = grayMask(["#.", ".#"]);
    const canvas = new FakeCanvas();
    const context = kit.objects.add(contextObject(raster(canvas)));
    const imports = clipMaskImports(kit.objects);
    imports._CGContextClipToMask?.(kit.args(context, f(0), f(0), f(10), f(10), pointer));
    expect(canvas.clips).toHaveLength(1);
    expect(canvas.clips[0]).toMatchObject({ ops: ["R0,5,5,5", "R5,0,5,5"] });
    expect(kit.objects.context(context)?.clip).toEqual([0, 0, 10, 10]);
  });

  test("a mask that is not an image leaves the clip alone", () => {
    installPath2D();
    const { kit } = grayMask(["#"]);
    const canvas = new FakeCanvas();
    const context = kit.objects.add(contextObject(raster(canvas)));
    clipMaskImports(kit.objects)._CGContextClipToMask?.(
      kit.args(context, f(0), f(0), f(10), f(10), 0),
    );
    expect(canvas.clips).toEqual([]);
  });

  test("ResetClip clears the tracked clip box and resets the canvas clip", () => {
    const { kit } = grayMask(["#"]);
    const canvas = new FakeCanvas();
    const context = kit.objects.add(contextObject(raster(canvas)));
    const object = kit.objects.context(context);
    if (object) object.clip = [1, 1, 5, 5];
    clipMaskImports(kit.objects)._CGContextResetClip?.(kit.args(context));
    expect(canvas.resets).toBe(1);
    expect(kit.objects.context(context)?.clip).toBeNull();
  });
});
