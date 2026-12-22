import { allocatorDenied } from "./allocator";
import { bridge, type Bridge } from "./bridge";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

const ATTRIBUTED = "NSAttributedString";
const MUTABLE_ATTRIBUTED = "NSMutableAttributedString";
const BOOLEAN_MASK = 0xff;

type Arguments = (index: number) => number;

function creators(
  host: CoreFoundationHost,
  tools: Bridge,
  make: (className: string, selector: string, args: number[]) => Promise<number>,
  denied: (a: Arguments) => boolean,
): Record<string, CoreFoundationFunction> {
  const { Second, Third, Fourth } = Argument;
  return {
    _CFAttributedStringCreate: (a) =>
      denied(a) ? 0 : make(ATTRIBUTED, "initWithString:attributes:", [a(Second), a(Third)]),
    _CFAttributedStringCreateMutable: (a) => (denied(a) ? 0 : make(MUTABLE_ATTRIBUTED, "init", [])),
    _CFAttributedStringCreateCopy: async (a) =>
      denied(a) ? 0 : tools.pointer(await host.send(a(Second), "copy")),
    _CFAttributedStringCreateMutableCopy: async (a) =>
      denied(a) ? 0 : tools.pointer(await host.send(a(Third), "mutableCopy")),
    _CFAttributedStringCreateWithSubstring: (a) =>
      denied(a) ? 0 : tools.copy(a(Second), "attributedSubstringFromRange:", [a(Third), a(Fourth)]),
  };
}

/** CFAttributedString over the NSAttributedString it is bridged to. */
export function attributedStringFunctions(
  host: CoreFoundationHost,
): Record<string, CoreFoundationFunction> {
  const tools = bridge(host);
  const { First, Second, Third, Fourth, Fifth, Sixth } = Argument;
  const make = async (className: string, selector: string, args: number[]): Promise<number> =>
    tools.pointer(await host.send(host.alloc(tools.cls(className)), selector, args));
  const length = async (string: number): Promise<number> =>
    Number(await host.send(string, "length"));
  /** Runs `read` only for an index inside the string, as the Get functions are undefined outside it. */
  const within =
    (read: (a: (index: number) => number) => Promise<number>): CoreFoundationFunction =>
    async (a) =>
      a(Second) < (await length(a(First))) ? read(a) : 0;
  const sent =
    (selector: string, words: readonly number[]): CoreFoundationFunction =>
    async (a) => {
      await host.send(
        a(First),
        selector,
        words.map((word) => a(word)),
      );
    };
  const read = (selector: string, words: readonly number[]) =>
    within(async (a) =>
      tools.pointer(
        await host.send(
          a(First),
          selector,
          words.map((word) => a(word)),
        ),
      ),
    );
  const denied = (a: (index: number) => number): boolean => allocatorDenied(host, a(First));
  return {
    ...creators(host, tools, make, denied),
    _CFAttributedStringGetString: async (a) => tools.pointer(await host.send(a(First), "string")),
    _CFAttributedStringGetMutableString: async (a) =>
      tools.pointer(await host.send(a(First), "mutableString")),
    _CFAttributedStringGetLength: (a) => length(a(First)),
    _CFAttributedStringBeginEditing: sent("beginEditing", []),
    _CFAttributedStringEndEditing: sent("endEditing", []),
    _CFAttributedStringReplaceString: sent("replaceCharactersInRange:withString:", [
      Second,
      Third,
      Fourth,
    ]),
    _CFAttributedStringReplaceAttributedString: sent(
      "replaceCharactersInRange:withAttributedString:",
      [Second, Third, Fourth],
    ),
    _CFAttributedStringRemoveAttribute: sent("removeAttribute:range:", [Fourth, Second, Third]),
    _CFAttributedStringSetAttribute: (a) =>
      a(Fifth)
        ? sent("addAttribute:value:range:", [Fourth, Fifth, Second, Third])(a)
        : sent("removeAttribute:range:", [Fourth, Second, Third])(a),
    _CFAttributedStringSetAttributes: (a) =>
      sent(a(Fifth) & BOOLEAN_MASK ? "setAttributes:range:" : "addAttributes:range:", [
        Fourth,
        Second,
        Third,
      ])(a),
    _CFAttributedStringGetAttribute: read("attribute:atIndex:effectiveRange:", [
      Third,
      Second,
      Fourth,
    ]),
    _CFAttributedStringGetAttributes: read("attributesAtIndex:effectiveRange:", [Second, Third]),
    _CFAttributedStringGetAttributeAndLongestEffectiveRange: read(
      "attribute:atIndex:longestEffectiveRange:inRange:",
      [Third, Second, Sixth, Fourth, Fifth],
    ),
    _CFAttributedStringGetAttributesAndLongestEffectiveRange: read(
      "attributesAtIndex:longestEffectiveRange:inRange:",
      [Second, Fifth, Third, Fourth],
    ),
  };
}
