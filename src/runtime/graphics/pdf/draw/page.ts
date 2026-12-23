import type { RasterContext } from "../../core-graphics/bitmap-context";
import type { PdfPage } from "../file/pages";
import { COLOR_OPERATORS } from "./color-operators";
import { OBJECT_OPERATORS } from "./forms";
import { Painter, startSetting, type Handler } from "./painter";
import { PATH_OPERATORS, STATE_OPERATORS } from "./path-operators";
import { prepare } from "./prepare";
import type { Scene } from "./scene";
import { TEXT_OPERATORS } from "./text-operators";

const MITER_LIMIT = 10;
const HANDLERS: ReadonlyMap<string, Handler> = new Map([
  ...STATE_OPERATORS,
  ...PATH_OPERATORS,
  ...COLOR_OPERATORS,
  ...TEXT_OPERATORS,
  ...OBJECT_OPERATORS,
]);

/** Gets a page ready and returns what draws it, in the page's own space, on a canvas. */
export async function preparePage(
  scene: Scene,
  page: PdfPage,
): Promise<(canvas: RasterContext) => void> {
  const { resources } = page,
    list = scene.operations(page, () => page.contents);
  await prepare(scene, list, resources);
  return (canvas) => {
    canvas.save();
    try {
      canvas.lineCap = "butt";
      canvas.lineJoin = "miter";
      canvas.miterLimit = MITER_LIMIT;
      canvas.setLineDash([]);
      canvas.lineDashOffset = 0;
      new Painter(startSetting(scene, canvas, resources), HANDLERS).run(list);
    } finally {
      canvas.restore();
      canvas.beginPath();
      scene.trim();
    }
  };
}
