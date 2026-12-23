import { WORD_BYTES } from "../../ios/abi/scalars";
import type { GuestMemory } from "../../memory/guest-memory";
import { Colors } from "./colors/model";
import {
  contextObject,
  type ContextObject,
  type CoreGraphicsObjc,
  type DataConsumerSink,
  type HandleTable,
  type ImageObject,
  type NewObject,
  type ProviderObject,
  type QuartzHeap,
  type QuartzObject,
  type SpaceObject,
} from "./quartz-types";
import type { RasterContext } from "./bitmap-context";

export { contextObject, floatWords } from "./quartz-types";
export type * from "./quartz-types";

const HANDLE_BYTES = 4;
const RGB_CHANNELS = 3;
const COLOR_MAXIMUM = 255;
const ALPHA_CHANNEL = 3;

/** Quartz objects live independently of Objective-C objects and retain their backing storage. */
export class QuartzObjects {
  readonly objects = new Map<number, QuartzObject>();
  readonly stacks = new Map<number, number[]>();
  readonly tables: HandleTable[] = [];
  readonly colors: Colors;
  /** Set by the pattern service; handles CGContextSetFill/StrokeColorWithColor for pattern colors. */
  applyPatternColor?: (
    context: number,
    color: number,
    stroke: boolean,
  ) => Promise<void> | undefined;
  /** Set by the data consumer service for the writers that accept a CGDataConsumer. */
  consumers?: DataConsumerSink;
  forgetContext: (pointer: number) => void = () => {};
  callGuest: ((target: number, args: number[]) => Promise<number>) | undefined;

  constructor(
    readonly cpu: GuestMemory,
    readonly heap: QuartzHeap,
    readonly objc: CoreGraphicsObjc,
  ) {
    this.colors = new Colors({
      allocate: (size) => heap.zero(size),
      free: (pointer) => heap.free(pointer),
      read: (pointer, size) => cpu.read(pointer, size),
      write: (pointer, bytes) => cpu.write(pointer, bytes),
      spaceComponents: (pointer) => this.space(pointer)?.components,
      spaceModel: (pointer) => this.space(pointer)?.model,
      spaceConversion: (pointer) => this.space(pointer)?.toRgba,
      retainObject: (pointer) => this.retain(pointer),
      releaseObject: (pointer) => this.release(pointer),
      createSpace: (components) => this.add({ kind: "space", components }),
      retainSpace: (pointer) => this.retain(pointer),
      releaseSpace: (pointer) => this.release(pointer),
    });
  }

  thread(): number {
    return this.objc.currentThreadId?.() ?? 0;
  }
  add(object: NewObject): number {
    const pointer = this.heap.zero(HANDLE_BYTES);
    if (pointer) this.objects.set(pointer, { ...object, refs: 1 });
    return pointer;
  }
  context(pointer: number): ContextObject | undefined {
    const object = this.objects.get(pointer);
    return object?.kind === "context" ? object : undefined;
  }
  space(pointer: number): SpaceObject | undefined {
    const object = this.objects.get(pointer);
    return object?.kind === "space" ? object : undefined;
  }
  provider(pointer: number): ProviderObject | undefined {
    const object = this.objects.get(pointer);
    return object?.kind === "provider" ? object : undefined;
  }
  image(pointer: number): ImageObject | undefined {
    const object = this.objects.get(pointer);
    return object?.kind === "image" ? object : undefined;
  }
  canvas(pointer: number): RasterContext | null {
    return this.context(pointer)?.canvas ?? null;
  }
  table(pointer: number): HandleTable | undefined {
    return this.tables.find((table) => table.has(pointer));
  }
  floats(pointer: number, count: number): number[] {
    const view = new DataView(this.cpu.read(pointer, count * WORD_BYTES).slice().buffer);
    return Array.from({ length: count }, (_, index) => view.getFloat32(index * WORD_BYTES, true));
  }
  providerSize(pointer: number): number {
    const provider = this.provider(pointer);
    if (!provider) return 0;
    if (provider.bytes) return provider.bytes.length;
    if (provider.memory) return provider.memory.size;
    return this.objc.funcs._CFDataGetLength(() => provider.data);
  }
  /** Bytes behind a provider of any kind. */
  providerBytes(pointer: number): Uint8Array | undefined {
    const provider = this.provider(pointer);
    if (!provider) return undefined;
    if (provider.bytes) return provider.bytes;
    if (provider.memory)
      return this.cpu.read(provider.memory.address, provider.memory.size).slice();
    const { funcs } = this.objc;
    return this.cpu
      .read(
        funcs._CFDataGetBytePtr(() => provider.data),
        funcs._CFDataGetLength(() => provider.data),
      )
      .slice();
  }

  retain(pointer: number): number {
    if (this.colors.has(pointer)) return this.colors.retain(pointer);
    const table = this.table(pointer);
    if (table) return table.retain(pointer);
    const object = this.objects.get(pointer);
    if (object) object.refs++;
    return object ? pointer : 0;
  }
  async release(pointer: number): Promise<void> {
    if (this.colors.has(pointer)) return this.colors.release(pointer);
    const table = this.table(pointer);
    if (table) return table.release(pointer);
    const object = this.objects.get(pointer);
    if (!object || --object.refs) return;
    this.objects.delete(pointer);
    this.heap.free(pointer);
    if (object.kind === "context") {
      this.forgetContext(pointer);
      await object.close?.();
      if (object.bitmap) {
        const { data } = object.bitmap;
        object.bitmap.close();
        await this.release(object.bitmap.space);
        if (object.release)
          await this.callGuest?.(object.release.callback, [object.release.info, data]);
      }
    }
    if (object.kind === "space" && object.base) await this.release(object.base);
    if (object.kind === "provider") await this.releaseProvider(object);
    if (object.kind === "image") {
      if (object.source) await this.release(object.source.provider);
      if (object.dataProvider) await this.release(object.dataProvider);
      await this.release(object.space);
    }
  }
  /** The RGBA values of the CGColors in a CFArray; undefined for anything else. */
  colorArray(array: number): (readonly number[])[] | undefined {
    if (!array) return undefined;
    const { funcs } = this.objc;
    const count = funcs._CFArrayGetCount(() => array);
    const colors: (readonly number[])[] = [];
    for (let index = 0; index < count; index++) {
      const color = this.colors.rgba(funcs._CFArrayGetValueAtIndex((i) => [array, index][i] ?? 0));
      if (!color) return undefined;
      colors.push(color);
    }
    return colors;
  }
  private async releaseProvider({ data, memory, release }: ProviderObject): Promise<void> {
    if (data) await this.objc.releaseObject(data);
    if (release) await this.callGuest?.(release.callback, [release.info]);
    if (memory?.release)
      await this.callGuest?.(memory.release, [memory.info, memory.address, memory.size]);
  }
  retainCount(pointer: number): number | undefined {
    return (
      this.colors.get(pointer)?.refs ??
      this.table(pointer)?.refs(pointer) ??
      this.objects.get(pointer)?.refs
    );
  }
  owns(pointer: number): boolean {
    return this.colors.has(pointer) || this.objects.has(pointer) || Boolean(this.table(pointer));
  }

  current(): number {
    return this.stacks.get(this.thread())?.at(-1) ?? 0;
  }
  push(pointer: number): void {
    const id = this.thread();
    const stack = this.stacks.get(id) ?? [];
    this.stacks.set(id, stack);
    stack.push(pointer);
  }
  pop(): void {
    const id = this.thread();
    const stack = this.stacks.get(id);
    if (!stack) return;
    stack.pop();
    if (!stack.length) this.stacks.delete(id);
  }
  async withContext<T>(canvas: RasterContext, callback: () => Promise<T> | T): Promise<T> {
    const id = this.thread();
    const stack = this.stacks.get(id) ?? [];
    const pointer = this.add(contextObject(canvas));
    if (!pointer) throw Error("Unable to allocate a Quartz drawing context");
    this.stacks.set(id, stack);
    stack.push(pointer);
    canvas.save();
    try {
      return await callback();
    } finally {
      for (let index = this.context(pointer)?.saves ?? 0; index >= 0; index--) canvas.restore();
      stack.pop();
      if (!stack.length) this.stacks.delete(id);
      await this.release(pointer);
    }
  }
  /** Bitmap contexts mirror guest memory, so drawing into one must load and store its pixels. */
  paint(pointer: number, draw: (canvas: RasterContext) => void): boolean {
    const object = this.context(pointer);
    if (!object) return false;
    object.bitmap?.refresh();
    try {
      draw(object.canvas);
    } finally {
      object.bitmap?.commit();
    }
    return true;
  }
  drawCurrent(draw: (canvas: RasterContext) => void): boolean {
    return this.paint(this.current(), draw);
  }
  setColor(channels: readonly number[], fill: boolean, stroke: boolean): void {
    const canvas = this.canvas(this.current());
    if (!canvas) return;
    const rgb = channels
      .slice(0, RGB_CHANNELS)
      .map((value) => Math.round(value * COLOR_MAXIMUM))
      .join(",");
    const color = `rgba(${rgb},${channels[ALPHA_CHANNEL] ?? 1})`;
    if (fill) canvas.fillStyle = color;
    if (stroke) canvas.strokeStyle = color;
  }
}
