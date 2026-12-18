import { Argument } from "../../objc/host";
import { classPointer, type UiContext } from "../touch/context";

const CLASS = "UILocalizedIndexedCollation";
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
const OTHER = "#";
/** Letters that do not decompose into a base letter but sort with one in English. */
const FOLDED: Readonly<Record<string, string>> = {
  Ø: "O",
  Æ: "A",
  Œ: "O",
  ß: "S",
  Ł: "L",
  Đ: "D",
  Ð: "D",
};
const COMBINING_MARKS = /\p{M}/gu;

/** The section title of `text` in English: its first letter without accents, or `#`. */
export function sectionTitleOf(text: string): string {
  const first = text.trim().charAt(0).toUpperCase();
  const folded = FOLDED[first] ?? first.normalize("NFD").replace(COMBINING_MARKS, "");
  return LETTERS.includes(folded) ? folded : OTHER;
}

/**
 * The English collation: sections A to Z and `#`, with the index titles the same. Other
 * languages are not localized, as the runtime reports an English device.
 */
export function installCollation(ctx: UiContext): void {
  const { method, hostClass, names, collections } = ctx;
  hostClass(CLASS, "NSObject");
  const titles = [...LETTERS, OTHER];
  const collator = new Intl.Collator("en");
  let current = 0;
  method(CLASS, true, "currentCollation", () => {
    current ||= ctx.alloc(classPointer(names, CLASS));
    return current;
  });
  for (const selector of ["sectionTitles", "sectionIndexTitles"])
    method(CLASS, false, selector, () =>
      collections.array(titles.map((title) => ctx.string(title))),
    );
  method(CLASS, false, "sectionForSectionIndexTitleAtIndex:", (_self, args) =>
    Math.min(Math.max(args(Argument.First), 0), titles.length - 1),
  );
  const collationString = async (object: number, selector: number): Promise<string> => {
    const value = Number(await ctx.send(object, ctx.selectorName(selector)));
    return value ? ctx.text(value) : "";
  };
  method(CLASS, false, "sectionForObject:collationStringSelector:", async (_self, args) =>
    titles.indexOf(
      sectionTitleOf(await collationString(args(Argument.First), args(Argument.Second))),
    ),
  );
  method(CLASS, false, "sortedArrayFromArray:collationStringSelector:", async (_self, args) => {
    const keyed = await Promise.all(
      collections.items(args(Argument.First)).map(async (object) => ({
        object,
        key: await collationString(object, args(Argument.Second)),
      })),
    );
    keyed.sort((left, right) => collator.compare(left.key, right.key));
    return collections.array(keyed.map(({ object }) => object));
  });
}
