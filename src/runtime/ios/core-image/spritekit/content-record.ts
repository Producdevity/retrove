import type { Box, NodeState } from "../../spritekit/nodes/node-state";
import type { DrawItem, DrawList } from "../../spritekit/render/draw-list";
import type { PaintedContent } from "../../spritekit/render/surface";
import { TexturePixels } from "../../spritekit/textures/pixels";
import type { Value } from "../objects/filter-values";
import type { FilterSetting } from "../objects/filters";

/** A row of values that is compared with the last one while it is written over it. */
class Track<Item> {
  readonly #items: Item[] = [];
  #length = 0;
  #same = true;

  add(item: Item): void {
    if (this.#items[this.#length] !== item) {
      this.#items[this.#length] = item;
      this.#same = false;
    }
    this.#length++;
  }
  /** Ends the row; whether it was the same as the one before. */
  finish(): boolean {
    const same = this.#same && this.#items.length === this.#length;
    this.#items.length = this.#length;
    this.#length = 0;
    this.#same = true;
    return same;
  }
}

/** Tells whether what a node contains would look as it did the last time. */
export class ContentRecord {
  readonly #numbers = new Track<number>();
  readonly #objects = new Track<object | undefined>();

  /** Notes how the content is drawn now; true when nothing about it has changed. */
  repeats({ list, device }: PaintedContent, { content }: NodeState, box: Readonly<Box>): boolean {
    this.#objects.add(device);
    for (const edge of box) this.#numbers.add(edge);
    if (content?.kind === "scene")
      for (const channel of content.background) this.#numbers.add(channel);
    this.#list(list);
    const numbers = this.#numbers.finish(),
      objects = this.#objects.finish();
    return numbers && objects;
  }
  #list(list: DrawList): void {
    this.#numbers.add(list.length);
    for (const item of list.items()) this.#item(item);
  }
  #item({ group, source, blend, color, smooth, mipmaps, corners }: DrawItem): void {
    const numbers = this.#numbers;
    numbers.add(blend);
    numbers.add(color);
    numbers.add(Number(group !== undefined));
    if (group) {
      numbers.add(Number(group.mask !== undefined));
      this.#list(group.list);
      if (group.mask) this.#list(group.mask);
      return;
    }
    this.#objects.add(source);
    numbers.add(Number(smooth));
    numbers.add(Number(mipmaps));
    for (const place of corners) numbers.add(place);
    const live = source instanceof TexturePixels ? source.live : undefined;
    if (!live) return;
    this.#objects.add(live.element);
    numbers.add(live.stamp);
  }
}

const sameNumbers = (first: readonly number[], second: readonly number[]): boolean =>
  first.length === second.length && first.every((value, at) => value === second[at]);
const words = ({ buffer, byteOffset, byteLength }: Uint8Array): Uint32Array =>
  new Uint32Array(buffer, byteOffset, Math.floor(byteLength / Uint32Array.BYTES_PER_ELEMENT));
/** Color tables have megabytes, so they are compared by words. */
function sameBytes(first: Uint8Array, second: Uint8Array): boolean {
  if (first.length !== second.length) return false;
  const [left, right] = [words(first), words(second)];
  for (let at = 0; at < left.length; at++) if (left[at] !== right[at]) return false;
  for (let at = left.byteLength; at < first.length; at++)
    if (first[at] !== second[at]) return false;
  return true;
}
const isNumbers = (value: Value | undefined): value is readonly number[] => Array.isArray(value);
function sameValue(first: Value | undefined, second: Value | undefined): boolean {
  if (isNumbers(first) && isNumbers(second)) return sameNumbers(first, second);
  if (first instanceof Uint8Array && second instanceof Uint8Array) return sameBytes(first, second);
  return first === second;
}
/** Whether two settings give the same output, whatever the `ignored` inputs hold. */
export const sameSetting = (
  first: FilterSetting,
  second: FilterSetting,
  ignored: readonly string[],
): boolean =>
  first.definition === second.definition &&
  [...first.values].every(
    ([key, value]) => ignored.includes(key) || sameValue(value, second.values.get(key)),
  );
