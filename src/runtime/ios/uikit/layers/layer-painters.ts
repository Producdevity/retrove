import type { CoreGraphics } from "../../../graphics/core-graphics/coregraphics";
import type { HostResult } from "../../objc/host";
import type { Implementation } from "../../objc/registrars";
import type { LayerDrawing, Replication } from "../image/image-types";
import type { ViewData } from "../touch/view-data";

/** The decoded pixels of a Quartz image. */
export interface Sprite {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
}
/** What painters read from Quartz. */
export interface PainterGraphics {
  pathSegments: CoreGraphics["pathSegments"];
  createPath: CoreGraphics["createPath"];
  pixels(pointer: number): Sprite | null;
  readonly colors: Pick<CoreGraphics["colors"], "rgba">;
}
/** What painters need from the runtime. */
export interface PainterHost {
  graphics(): PainterGraphics | undefined;
  send(receiver: number, selector: string, args?: number[]): Promise<HostResult>;
  elements(array: number): readonly number[];
  text(pointer: number): string;
  now(): number;
  lookup(classPointer: number, selector: string): Implementation;
  read(address: number): number;
  data(pointer: number): ViewData;
}
/** What a painter needs to draw. */
export type PaintHost = Omit<PainterHost, "lookup" | "read" | "data">;
/** A layer class that draws its own contents. */
export interface LayerPainter {
  /** A selector only this class (and its subclasses) answers. */
  readonly probe: string;
  /** The layer changes with time even when nothing sets it. */
  readonly animated?: boolean;
  draw(layer: number, state: ViewData, context: CanvasRenderingContext2D): Promise<void> | void;
  replication?(state: ViewData): Replication | undefined;
}

/** Finds the painter of a layer from the class it was created from. */
export class LayerPainters {
  constructor(
    private readonly host: Pick<PainterHost, "lookup" | "read" | "data">,
    private readonly painters: readonly LayerPainter[],
  ) {}
  #find(pointer: number): LayerPainter | undefined {
    if (!pointer) return undefined;
    const klass = this.host.read(pointer);
    return this.painters.find((painter) => this.host.lookup(klass, painter.probe));
  }
  has(pointer: number): boolean {
    return this.#find(pointer) !== undefined;
  }
  async draw(pointer: number, context: CanvasRenderingContext2D): Promise<void> {
    await this.#find(pointer)?.draw(pointer, this.host.data(pointer), context);
  }
  drawing(pointer: number): LayerDrawing | undefined {
    const painter = this.#find(pointer);
    if (!painter) return undefined;
    const replication = painter.replication?.(this.host.data(pointer));
    return { animated: Boolean(painter.animated), ...(replication ? { replication } : {}) };
  }
}
