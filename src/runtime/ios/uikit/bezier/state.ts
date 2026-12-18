import type { CoreGraphics } from "../../../graphics/core-graphics/coregraphics";
import type { Point, Segment } from "../../../graphics/core-graphics/paths";
import type { InstanceValues } from "../../objc/instance-values";
import { floatFromBits } from "../../abi/scalars";
import type { UIKitHost } from "../host";

export const BEZIER_PATH = "UIBezierPath";
const POINT_FLOATS = 2;

/** What a UIBezierPath holds besides its plain properties. */
export interface BezierModel {
  segments: Segment[];
  dash: number[];
  phase: number;
  /** A CGPath handed out by `CGPath`, owned here and dropped when the path changes. */
  cgPath: number;
}
export interface BezierHost extends UIKitHost {
  coreGraphics(): CoreGraphics | undefined;
}
type Arguments = (index: number) => number;

/** The pieces the UIBezierPath method groups share. */
export class BezierPaths {
  readonly #models = new Map<number, BezierModel>();
  constructor(
    readonly host: BezierHost,
    readonly values: () => InstanceValues,
  ) {}
  get(self: number): BezierModel {
    let model = this.#models.get(self);
    if (!model) this.#models.set(self, (model = { segments: [], dash: [], phase: 0, cgPath: 0 }));
    return model;
  }
  forget(self: number): void {
    this.#models.delete(self);
  }
  floats(args: Arguments, count: number, from = 0): number[] {
    return Array.from({ length: count }, (_, index) => floatFromBits(args(from + index)));
  }
  point(args: Arguments, from = 0): Point {
    const [x = 0, y = 0] = this.floats(args, POINT_FLOATS, from);
    return [x, y];
  }
  /** Drops the CGPath handed out earlier, which no longer matches. */
  async dropPath(self: number): Promise<void> {
    const model = this.get(self),
      old = model.cgPath;
    model.cgPath = 0;
    if (old) await this.host.coreGraphics()?.release(old);
  }
  async edit(self: number, change: (segments: Segment[]) => void): Promise<void> {
    change(this.get(self).segments);
    await this.dropPath(self);
  }
  /** An autoreleased path of class `klass` holding `segments`. */
  make(klass: number, segments: readonly Segment[]): number {
    const pointer = this.host.alloc(klass);
    this.get(pointer).segments = [...segments];
    return this.host.autorelease(pointer);
  }
}
