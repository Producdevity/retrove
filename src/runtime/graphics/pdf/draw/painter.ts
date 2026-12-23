import type { AffineTransform } from "../../core-graphics/affine";
import type { RasterContext } from "../../core-graphics/bitmap-context";
import type { Point, Segment } from "../../core-graphics/paths";
import { numberValue, type Fields, type PdfObject } from "../file/objects";
import type { Operation } from "./content";
import type { Scene } from "./scene";
import { INITIAL_STATE, type GraphicsState } from "./state";
import { Surface } from "./surface";

/** Operations one page may run, forms and patterns included. */
const MAX_OPERATIONS = 1_000_000;
const MAX_DEPTH = 20;
const MAX_SAVES = 512;
const IDENTITY: AffineTransform = [1, 0, 0, 1, 0, 0];

export type Handler = (painter: Painter, operands: readonly PdfObject[]) => void;
export interface Budget {
  left: number;
  /** The contents being drawn, none of which may use itself. */
  readonly active: Set<readonly Operation[]>;
}
/** What a content is drawn with. */
export interface Setting {
  readonly scene: Scene;
  readonly surface: Surface;
  readonly resources: Fields;
  readonly state: GraphicsState;
  readonly budget: Budget;
  readonly depth: number;
  /** False inside uncolored patterns and glyphs, which must not choose colors. */
  readonly colored: boolean;
}

/** Runs one content: the state, the path and the text position its operators work on. */
export class Painter {
  state: GraphicsState;
  path: Segment[] = [];
  /** The rule of a clip that waits for the next painting operator. */
  pendingClip: CanvasFillRule | undefined;
  textMatrix: AffineTransform = IDENTITY;
  lineMatrix: AffineTransform = IDENTITY;
  /** The glyphs of a text object that become a clip at its end, in user space. */
  textClip: Segment[] | undefined;
  /** The transform the content began with, which patterns are placed in. */
  readonly base: AffineTransform;
  private readonly saved: GraphicsState[] = [];
  private hidden = 0;

  constructor(
    readonly setting: Setting,
    private readonly handlers: ReadonlyMap<string, Handler>,
  ) {
    this.state = setting.state;
    this.base = setting.surface.matrix;
  }
  get surface(): Surface {
    return this.setting.surface;
  }
  get canvas(): RasterContext {
    return this.setting.surface.canvas;
  }
  get scene(): Scene {
    return this.setting.scene;
  }
  get resources(): Fields {
    return this.setting.resources;
  }
  set(change: Partial<GraphicsState>): void {
    this.state = { ...this.state, ...change };
  }
  setText(change: Partial<GraphicsState["text"]>): void {
    this.set({ text: { ...this.state.text, ...change } });
  }
  save(): void {
    if (this.saved.length >= MAX_SAVES) {
      this.hidden++;
      return;
    }
    this.saved.push(this.state);
    this.canvas.save();
  }
  restore(): void {
    if (this.hidden) {
      this.hidden--;
      return;
    }
    const state = this.saved.pop();
    if (!state) return;
    this.state = state;
    this.canvas.restore();
  }
  currentPoint(): Point {
    for (let index = this.path.length - 1; index >= 0; index--) {
      const segment = this.path[index];
      if (segment && segment.op !== "close") return segment.to;
    }
    return [0, 0];
  }
  resource(kind: string, name: string): PdfObject | undefined {
    return this.resources.fields(kind)?.entry(name);
  }
  run(list: readonly Operation[]): void {
    const { budget } = this.setting;
    for (const { operator, operands } of list) {
      if (--budget.left < 0) break;
      this.handlers.get(operator)?.(this, operands);
    }
    this.hidden = 0;
    while (this.saved.length) this.restore();
  }
  /** Runs a content inside this one, on this surface unless another is given. */
  nested(list: readonly Operation[], change: Partial<Setting> & Pick<Setting, "state">): void {
    const depth = this.setting.depth + 1;
    const { active } = this.setting.budget;
    if (depth > MAX_DEPTH || active.has(list)) return;
    active.add(list);
    new Painter({ ...this.setting, ...change, depth }, this.handlers).run(list);
    active.delete(list);
  }
}
export const startSetting = (scene: Scene, canvas: RasterContext, resources: Fields): Setting => ({
  ...{ scene, resources },
  surface: new Surface(canvas),
  state: INITIAL_STATE,
  budget: { left: MAX_OPERATIONS, active: new Set() },
  depth: 0,
  colored: true,
});

export const operandNumbers = (operands: readonly PdfObject[]): number[] =>
  operands.map(numberValue).filter((value) => value !== undefined);
export const operandName = (operands: readonly PdfObject[]): string | undefined => {
  const last = operands.at(-1);
  return last?.kind === "name" ? last.value : undefined;
};
