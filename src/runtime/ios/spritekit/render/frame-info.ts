import { catalogFont } from "../../uikit/font-catalog";
import { defaultFont } from "../../uikit/fonts";
import { BlendMode, HorizontalAlignment, VerticalAlignment } from "../constants";
import { Matrix } from "../nodes/matrix";
import type { LabelContent, NodeState } from "../nodes/node-state";
import type { Extent } from "../view/scene-space";
import type { ViewState } from "../view/view-state";
import type { DrawList } from "./draw-list";
import type { Rasterizer } from "./rasters";
import { placeCorners } from "./sprite-painter";

const FONT = "Helvetica";
const FONT_SIZE = 12;
const MARGIN = 4;
const MILLISECONDS_PER_SECOND = 1000;

function countNodes(node: NodeState): number {
  return node.children.reduce((total, child) => total + countNodes(child), 1);
}

/** The frame rate, node and draw counts a view can show in its corner. */
export class FrameInfo {
  readonly #matrix = new Matrix();
  readonly #label: LabelContent = {
    kind: "label",
    text: undefined,
    fontName: FONT,
    font: catalogFont(FONT, FONT_SIZE) ?? defaultFont,
    fontSize: FONT_SIZE,
    fontColor: [1, 1, 1, 1],
    color: undefined,
    blendFactor: 0,
    blendMode: BlendMode.Alpha,
    horizontal: HorizontalAlignment.Right,
    vertical: VerticalAlignment.Baseline,
    version: 0,
    measured: undefined,
    raster: undefined,
  };
  #frames = 0;
  #since = performance.now();
  #rate = 0;
  constructor(private readonly rasterizer: Rasterizer) {}

  paint(
    list: DrawList,
    { showsNodes, showsDraws, showsFps }: ViewState,
    scene: NodeState,
    draws: number,
    extent: Extent,
  ): void {
    this.#countFrame();
    const parts = [
      showsNodes ? `nodes:${countNodes(scene) - 1}` : "",
      showsDraws ? `draws:${draws}` : "",
      showsFps ? `${this.#rate.toFixed(1)} fps` : "",
    ];
    const text = parts.filter(Boolean).join("  ");
    const label = this.#label;
    if (label.text !== text) {
      label.text = text;
      label.version++;
    }
    const raster = this.rasterizer.label(label);
    if (!raster) return;
    const [x, y, width, height] = raster.box;
    const item = list.add(0, BlendMode.Alpha, raster.pixels);
    this.#matrix.set(1, 0, 0, -1, extent.width - MARGIN, extent.height - MARGIN);
    placeCorners(item, this.#matrix, x, y, x + width, y + height);
    item.setColor(1, 1, 1, 1);
  }
  #countFrame(): void {
    this.#frames++;
    const time = performance.now(),
      seconds = (time - this.#since) / MILLISECONDS_PER_SECOND;
    if (seconds < 1) return;
    this.#rate = this.#frames / seconds;
    this.#frames = 0;
    this.#since = time;
  }
}
