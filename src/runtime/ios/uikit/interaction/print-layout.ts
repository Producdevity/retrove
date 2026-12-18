import { WORD_BYTES } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { structureMethod } from "../host";
import type { UiContext } from "../touch/context";

const FORMATTER = "UIPrintFormatter";
const RENDERER = "UIPrintPageRenderer";
const NO_INSETS = [0, 0, 0, 0] as const;
const RENDERER_SLOT = "printPageRenderer";
const FORMATTERS = "printFormatters";
const START_PAGE = "startPage";
const NO_OPS = [
  "prepareForDrawingPages:",
  "drawPageAtIndex:inRect:",
  "drawContentForPageAtIndex:inRect:",
  "drawHeaderForPageAtIndex:inRect:",
  "drawFooterForPageAtIndex:inRect:",
  "drawPrintFormatter:forPageAtIndex:",
] as const;

/**
 * UIPrintFormatter and UIPrintPageRenderer keep the layout the app describes. There is no printer
 * to lay pages out for, so a formatter has no pages and nothing is drawn.
 */
export function installPrintLayout(ctx: UiContext): void {
  const { method, hostClass, stored, collections } = ctx;
  hostClass(FORMATTER, "NSObject");
  hostClass(RENDERER, "NSObject");
  stored.install(FORMATTER, [
    { kind: "floats", name: "contentInsets", fallback: NO_INSETS },
    { kind: "floats", name: "perPageContentInsets", fallback: NO_INSETS },
    { kind: "word", name: "maximumContentHeight" },
    { kind: "word", name: "maximumContentWidth" },
    { kind: "word", name: START_PAGE },
    { kind: "word", name: RENDERER_SLOT, setters: [] },
  ]);
  method(FORMATTER, false, "pageCount", () => 0);
  method(
    FORMATTER,
    false,
    "rectForPageAtIndex:",
    structureMethod((_self, _args, out) => {
      for (let word = 0; word < NO_INSETS.length; word++) ctx.write(out + word * WORD_BYTES, 0);
    }),
  );
  method(FORMATTER, false, "drawInRect:forPageAtIndex:", () => undefined);
  method(FORMATTER, false, "dealloc", (self) => ctx.deallocObject(self));
  const formatters = (renderer: number): number[] => {
    const array = stored.get(renderer, FORMATTERS);
    return array ? [...collections.items(array)] : [];
  };
  const setFormatters = async (renderer: number, next: readonly number[]): Promise<void> => {
    for (const formatter of formatters(renderer)) stored.set(formatter, RENDERER_SLOT, 0);
    await stored.hold(renderer, FORMATTERS, collections.array(next));
    for (const formatter of next) stored.set(formatter, RENDERER_SLOT, renderer);
  };
  method(FORMATTER, false, "removeFromPrintPageRenderer", async (self) => {
    const renderer = stored.get(self, RENDERER_SLOT);
    if (renderer)
      await setFormatters(
        renderer,
        formatters(renderer).filter((item) => item !== self),
      );
  });
  installRenderer(ctx, formatters, setFormatters);
}

function installRenderer(
  ctx: UiContext,
  formatters: (renderer: number) => number[],
  setFormatters: (renderer: number, next: readonly number[]) => Promise<void>,
): void {
  const { method, stored, collections, send } = ctx;
  stored.install(RENDERER, [
    { kind: "word", name: "headerHeight" },
    { kind: "word", name: "footerHeight" },
    { kind: "floats", name: "paperRect", fallback: NO_INSETS, setters: [] },
    { kind: "floats", name: "printableRect", fallback: NO_INSETS, setters: [] },
  ]);
  method(RENDERER, false, "printFormatters", (self) => stored.get(self, FORMATTERS));
  method(RENDERER, false, "setPrintFormatters:", (self, args) => {
    const array = args(Argument.First);
    return setFormatters(self, array ? collections.items(array) : []);
  });
  method(RENDERER, false, "addPrintFormatter:startingAtPageAtIndex:", async (self, args) => {
    const formatter = args(Argument.First);
    stored.set(formatter, START_PAGE, args(Argument.Second));
    await setFormatters(self, [
      ...formatters(self).filter((item) => item !== formatter),
      formatter,
    ]);
  });
  const pageCount = async (formatter: number) => Number(await send(formatter, "pageCount"));
  method(RENDERER, false, "numberOfPages", async (self) => {
    let pages = 0;
    for (const formatter of formatters(self))
      pages = Math.max(pages, stored.get(formatter, START_PAGE) + (await pageCount(formatter)));
    return pages;
  });
  method(RENDERER, false, "printFormattersForPageAtIndex:", async (self, args) => {
    const matches: number[] = [];
    for (const formatter of formatters(self)) {
      const start = stored.get(formatter, START_PAGE);
      const page = args(Argument.First);
      if (page >= start && page < start + (await pageCount(formatter))) matches.push(formatter);
    }
    return matches.length ? collections.array(matches) : 0;
  });
  for (const selector of NO_OPS) method(RENDERER, false, selector, () => undefined);
  method(RENDERER, false, "dealloc", (self) => {
    for (const formatter of formatters(self)) stored.set(formatter, RENDERER_SLOT, 0);
    return ctx.deallocObject(self);
  });
}
