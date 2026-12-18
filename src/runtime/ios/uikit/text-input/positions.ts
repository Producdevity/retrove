import { Argument, type FoundationHost } from "../../objc/host";
import { TextInputClass } from "./constants";
import type { Span } from "./units";

const HASH_MULTIPLIER = 31;
const OBJECT = "NSObject";

/**
 * UITextPosition and UITextRange, and the host classes that hold their offsets. Offsets count
 * UTF-16 code units. Positions or ranges of any other class, such as an app's own subclass,
 * are not understood here and read as invalid.
 */
export class TextPositions {
  private readonly positions = new Map<number, number>();
  private readonly ranges = new Map<number, Span>();
  private readonly position: number;
  private readonly range: number;
  constructor(private readonly host: FoundationHost) {
    host.hostClass(TextInputClass.Position, OBJECT);
    host.hostClass(TextInputClass.Range, OBJECT);
    this.position = host.hostClass(TextInputClass.ConcretePosition, TextInputClass.Position);
    this.range = host.hostClass(TextInputClass.ConcreteRange, TextInputClass.Range);
    this.install();
  }

  /** A new autoreleased position. */
  create(offset: number): number {
    const pointer = this.host.alloc(this.position);
    this.positions.set(pointer, offset);
    return this.host.autorelease(pointer);
  }

  /** A new autoreleased range; its ends are put in order. */
  createRange(first: number, second: number): number {
    const pointer = this.host.alloc(this.range);
    this.ranges.set(pointer, [Math.min(first, second), Math.max(first, second)]);
    return this.host.autorelease(pointer);
  }

  offset(pointer: number): number | undefined {
    return this.positions.get(pointer);
  }

  span(pointer: number): Span | undefined {
    return this.ranges.get(pointer);
  }

  private install(): void {
    const { host } = this;
    const base = (selector: string, body: () => number) =>
      host.method(TextInputClass.Range, false, selector, body);
    base("start", () => 0);
    base("end", () => 0);
    base("isEmpty", () => 1);
    const range = (selector: string, body: (self: number, span: Span) => number) =>
      host.method(TextInputClass.ConcreteRange, false, selector, (self) => {
        const span = this.ranges.get(self);
        return span ? body(self, span) : 0;
      });
    range("start", (_self, [start]) => this.create(start));
    range("end", (_self, [, end]) => this.create(end));
    range("isEmpty", (_self, [start, end]) => Number(start === end));
    range("hash", (_self, [start, end]) => (Math.imul(start, HASH_MULTIPLIER) + end) >>> 0);
    range("description", (_self, [start, end]) =>
      host.autorelease(host.string(`<RetroveTextRange: {${start}, ${end - start}}>`)),
    );
    host.method(TextInputClass.ConcreteRange, false, "isEqual:", (self, args) => {
      const own = this.ranges.get(self);
      const other = this.ranges.get(args(Argument.First));
      return Number(Boolean(own && other && own[0] === other[0] && own[1] === other[1]));
    });
    const place = (selector: string, body: (offset: number) => number) =>
      host.method(TextInputClass.ConcretePosition, false, selector, (self) => {
        const offset = this.positions.get(self);
        return offset === undefined ? 0 : body(offset);
      });
    place("hash", (offset) => offset);
    place("description", (offset) =>
      host.autorelease(host.string(`<RetroveTextPosition: ${offset}>`)),
    );
    host.method(TextInputClass.ConcretePosition, false, "isEqual:", (self, args) => {
      const own = this.positions.get(self);
      return Number(own !== undefined && own === this.positions.get(args(Argument.First)));
    });
    host.method(TextInputClass.ConcretePosition, false, "dealloc", (self) => {
      this.positions.delete(self);
      host.destroy(self);
    });
    host.method(TextInputClass.ConcreteRange, false, "dealloc", (self) => {
      this.ranges.delete(self);
      host.destroy(self);
    });
  }
}
