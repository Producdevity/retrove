import type { HostMethod } from "../../objc/host";
import { objectResult, type UIKitHost } from "../host";
import { TextDirection } from "./constants";
import { TextLayout, type Measure } from "./geometry";
import type { TextPositions } from "./positions";
import type { InputStates, Marked, TextInputTarget } from "./state";
import type { Span } from "./units";

/** What the selector groups of one text class share. */
export class InputContext {
  constructor(
    readonly host: UIKitHost,
    readonly className: string,
    readonly target: TextInputTarget,
    readonly positions: TextPositions,
    readonly states: InputStates,
    readonly measure: Measure,
  ) {}

  readonly method = (selector: string, body: HostMethod): void => {
    this.host.method(this.className, false, selector, body);
  };

  text(self: number): string {
    return this.target.text(self);
  }

  layout(self: number): TextLayout {
    return new TextLayout(this.text(self), this.target.box(self), this.measure);
  }

  /** Display lines, only for the directions that need them. */
  linesFor(self: number, direction: number) {
    const vertical = direction === TextDirection.Up || direction === TextDirection.Down;
    return vertical ? this.layout(self).lines : [];
  }

  /** An offset kept inside the text, as a stale position may lie past a shorter text. */
  clamp(self: number, offset: number): number {
    return Math.min(Math.max(0, offset), this.text(self).length);
  }

  offset(self: number, pointer: number): number | undefined {
    const offset = this.positions.offset(pointer);
    return offset === undefined ? undefined : this.clamp(self, offset);
  }

  span(self: number, pointer: number): Span | undefined {
    const span = this.positions.span(pointer);
    return span && [this.clamp(self, span[0]), this.clamp(self, span[1])];
  }

  /** The selection as start and end offsets inside the text. */
  selected(self: number): Span {
    const [start, length] = this.target.selection(self);
    const from = this.clamp(self, start);
    return [from, this.clamp(self, from + length)];
  }

  /** The marked text, unless the text has changed since it was marked. */
  marked(self: number): Marked | undefined {
    const state = this.states.get(self);
    if (state.marked && state.marked.text !== this.text(self)) state.marked = undefined;
    return state.marked;
  }

  async dictionary(entries: readonly (readonly [string, number])[]): Promise<number> {
    const { host } = this;
    const result = objectResult(
      await host.send(host.hostClass("NSMutableDictionary", "NSObject"), "dictionary"),
    );
    for (const [name, value] of entries)
      if (value) await host.send(result, "setObject:forKey:", [value, host.string(name)]);
    return result;
  }
}
