import { Argument, type HostMethod } from "../../objc/host";
import { objectResult, type UIKitHost } from "../host";
import { TextInputClass, isForward } from "./constants";
import { atBoundary, enclosing, nextBoundary, withinUnit } from "./units";

interface Document {
  readonly text: string;
  readonly offset: (position: number) => Promise<number>;
  readonly position: (offset: number) => Promise<number>;
  readonly range: (start: number, end: number) => Promise<number>;
}

/** Reads any UITextInput through its public selectors. */
async function readDocument(host: UIKitHost, input: number): Promise<Document> {
  const send = async (selector: string, args: number[] = []) =>
    objectResult(await host.send(input, selector, args));
  const begin = await send("beginningOfDocument");
  const all = await send("textRangeFromPosition:toPosition:", [begin, await send("endOfDocument")]);
  const text = await send("textInRange:", [all]);
  const position = (offset: number) => send("positionFromPosition:offset:", [begin, offset]);
  return {
    text: text ? host.text(text) : "",
    position,
    offset: async (value) =>
      Number(await host.send(input, "offsetFromPosition:toPosition:", [begin, value])) | 0,
    range: async (start, stop) =>
      send("textRangeFromPosition:toPosition:", [await position(start), await position(stop)]),
  };
}

/**
 * UITextInputStringTokenizer: character, word, sentence, paragraph and document units found in
 * the text an input reports. Line units are the text's own lines, split at line feeds, because
 * the tokenizer sees only the text and not how it wraps.
 */
export function installTokenizer(host: UIKitHost): void {
  host.hostClass(TextInputClass.Tokenizer, "NSObject");
  const inputs = new Map<number, number>();
  const method = (selector: string, body: HostMethod) =>
    host.method(TextInputClass.Tokenizer, false, selector, body);
  const ask = async <T>(
    self: number,
    pointer: number,
    answer: (document: Document, at: number) => T | Promise<T>,
  ): Promise<T | undefined> => {
    const input = inputs.get(self);
    if (!input || !pointer) return undefined;
    const document = await readDocument(host, input);
    const at = Math.min(Math.max(0, await document.offset(pointer)), document.text.length);
    return answer(document, at);
  };
  method("initWithTextInput:", (self, args) => {
    inputs.set(self, args(Argument.First));
    return self;
  });
  method("dealloc", (self) => {
    inputs.delete(self);
    host.destroy(self);
  });
  method("isPosition:atBoundary:inDirection:", async (self, args) =>
    Number(
      await ask(self, args(Argument.First), ({ text }, at) =>
        atBoundary(text, at, args(Argument.Second), isForward(args(Argument.Third))),
      ),
    ),
  );
  method("isPosition:withinTextUnit:inDirection:", async (self, args) =>
    Number(
      await ask(self, args(Argument.First), ({ text }, at) =>
        withinUnit(text, at, args(Argument.Second), isForward(args(Argument.Third))),
      ),
    ),
  );
  method("positionFromPosition:toBoundary:inDirection:", async (self, args) => {
    const found = await ask(self, args(Argument.First), async (document, at) => {
      const target = nextBoundary(
        document.text,
        at,
        args(Argument.Second),
        isForward(args(Argument.Third)),
      );
      return target === undefined ? 0 : document.position(target);
    });
    return found ?? 0;
  });
  method("rangeEnclosingPosition:withGranularity:inDirection:", async (self, args) => {
    const found = await ask(self, args(Argument.First), async (document, at) => {
      const span = enclosing(
        document.text,
        at,
        args(Argument.Second),
        isForward(args(Argument.Third)),
      );
      return span ? document.range(span[0], span[1]) : 0;
    });
    return found ?? 0;
  });
}
