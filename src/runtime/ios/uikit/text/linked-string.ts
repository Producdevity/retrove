import type { LinkedText } from "../../objc/string-objects";
import { objectResult, type UIKitHost } from "../host";
import type { AttributedText } from "./attributed-model";

export type LinkedTextHost = UIKitHost & { readonly linkedText: LinkedText };

const MUTABLE_STRING = "NSMutableString";

/** The part of a text that changed: `length` units at `start` became `text`. */
export function changedRange(before: string, after: string) {
  const shared = Math.min(before.length, after.length);
  let start = 0,
    end = 0;
  while (start < shared && before[start] === after[start]) start++;
  while (end < shared - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  return {
    start,
    length: before.length - start - end,
    text: after.slice(start, after.length - end),
  };
}

/** The mutable strings that stand for the characters of mutable attributed strings. */
export class LinkedStrings {
  readonly #strings = new Map<number, number>();
  constructor(
    private readonly host: LinkedTextHost,
    private readonly model: (attributed: number) => AttributedText,
  ) {}
  /** Told about edits made through a string, when somebody follows them. */
  edited: ((attributed: number, change: ReturnType<typeof changedRange>) => void) | undefined;
  /** The string of an attributed string; edits to it keep the attributes around them. */
  async get(attributed: number): Promise<number> {
    const known = this.#strings.get(attributed);
    if (known !== undefined) return known;
    const { host } = this,
      model = this.model(attributed);
    if (host.text(objectResult(await host.send(attributed, "string"))) !== model.text)
      throw new Error("mutableString is not implemented for subclasses that store their own text");
    const string = host.alloc(host.hostClass(MUTABLE_STRING, "NSString"));
    host.linkedText.set(string, model.text);
    this.#strings.set(attributed, string);
    host.linkedText.follow(string, (after) => {
      if (after === model.text) return;
      const change = changedRange(model.text, after);
      model.replace(change.start, change.length, change.text);
      this.edited?.(attributed, change);
    });
    return string;
  }
  /** Brings the string up to date after the attributed string itself was edited. */
  refresh(attributed: number): void {
    const string = this.#strings.get(attributed);
    if (string === undefined) return;
    const { text } = this.model(attributed);
    if (this.host.text(string) !== text) this.host.linkedText.set(string, text);
  }
  async drop(attributed: number): Promise<void> {
    const string = this.#strings.get(attributed);
    if (string === undefined) return;
    this.#strings.delete(attributed);
    this.host.linkedText.follow(string, undefined);
    await this.host.release(string);
  }
}
