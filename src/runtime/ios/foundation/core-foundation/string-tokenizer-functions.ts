import { languageTag } from "../calendar/symbols";
import { tokenize, TokenType, type Token } from "../text/string-tokens";
import { allocatorDenied } from "./allocator";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const CLASS = "CFStringTokenizer";
const WORD = Uint32Array.BYTES_PER_ELEMENT;
const NOT_FOUND = -1;
/** CFStringTokenizer options carry the unit in the low bits and attribute requests above them. */
const UNIT_MASK = 0xffff;
const LOCALE_IDENTIFIER = "localeIdentifier";

interface TokenizerState {
  string: number;
  locale: number;
  unit: number;
  tag: string;
  tokens: Token[];
  /** Index of the current token; -1 before the first one. */
  current: number;
}

const typeAt = (target: TokenizerState): number => target.tokens[target.current]?.type ?? 0;

/** CFStringTokenizer: Intl.Segmenter tokens of a string range, with a cursor over them. */
export function stringTokenizerFunctions(
  host: CoreFoundationHost,
): Record<string, CoreFoundationFunction> {
  const states = new Map<number, TokenizerState>();
  host.hostClass(CLASS, "NSObject");
  const state = (pointer: number): TokenizerState => {
    const found = states.get(pointer);
    if (!found) throw new Error("Invalid CFStringTokenizer.");
    return found;
  };
  const load = (target: TokenizerState, string: number, start: number, length: number): void => {
    const text = host.text(string);
    if (start < 0 || length < 0 || start + length > text.length)
      throw new Error("CFRange outside string");
    target.tokens = tokenize(text, start, length, target.unit, target.tag);
    target.current = NOT_FOUND;
  };
  const keep = async (target: TokenizerState, string: number): Promise<void> => {
    const previous = target.string;
    target.string = host.retain(string);
    if (previous) await host.release(previous);
  };
  const identifier = async (locale: number): Promise<string> => {
    const result = locale ? await host.send(locale, LOCALE_IDENTIFIER) : 0;
    return typeof result === "number" && result ? host.text(result) : "";
  };
  host.method(CLASS, false, "dealloc", async (self) => {
    const target = state(self);
    states.delete(self);
    if (target.string) await host.release(target.string);
    if (target.locale) await host.release(target.locale);
    host.destroy(self);
  });
  return {
    _CFStringTokenizerCreate: async (a) => {
      if (allocatorDenied(host, a(0)) || !a(1)) return 0;
      const pointer = host.alloc(host.names.get(CLASS) ?? 0);
      const target: TokenizerState = {
        string: 0,
        locale: a(Argument.Sixth) ? host.retain(a(Argument.Sixth)) : 0,
        unit: a(Argument.Fifth) & UNIT_MASK,
        tag: languageTag(await identifier(a(Argument.Sixth))),
        tokens: [],
        current: NOT_FOUND,
      };
      states.set(pointer, target);
      await keep(target, a(1));
      load(target, a(1), a(Argument.Third), a(Argument.Fourth));
      return pointer;
    },
    _CFStringTokenizerSetString: async (a) => {
      const target = state(a(0));
      await keep(target, a(1));
      load(target, a(1), a(Argument.Third), a(Argument.Fourth));
    },
    ...tokenizerCursor(host, state),
  };
}

function tokenizerCursor(
  host: CoreFoundationHost,
  state: (pointer: number) => TokenizerState,
): Record<string, CoreFoundationFunction> {
  return {
    _CFStringTokenizerAdvanceToNextToken: (a) => {
      const target = state(a(0));
      if (target.current + 1 >= target.tokens.length) return TokenType.None;
      target.current++;
      return typeAt(target);
    },
    _CFStringTokenizerGoToTokenAtIndex: (a) => {
      const target = state(a(0)),
        index = a(1);
      const found = target.tokens.findIndex(
        (token) => index >= token.start && index < token.start + token.length,
      );
      const following = target.tokens.findIndex((token) => token.start > index);
      target.current = found >= 0 ? found : (following < 0 ? target.tokens.length : following) - 1;
      return found >= 0 ? typeAt(target) : TokenType.None;
    },
    _CFStringTokenizerGetCurrentTokenRange: (a) => {
      const target = state(a(1)),
        token = target.tokens[target.current];
      host.write(a(0), token?.start ?? NOT_FOUND);
      host.write(a(0) + WORD, token?.length ?? 0);
    },
    _CFStringTokenizerCopyCurrentTokenAttribute: () => 0,
    _CFStringTokenizerGetCurrentSubTokens: () => 0,
    _CFStringTokenizerCopyBestStringLanguage: () => 0,
  };
}
