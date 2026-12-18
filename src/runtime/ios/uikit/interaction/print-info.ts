import { floatFromBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { classPointer, type UiContext } from "../touch/context";

const INFO = "UIPrintInfo";
const PAPER = "UIPrintPaper";
/** UIPrintInfoDuplexLongEdge. */
const DUPLEX_LONG_EDGE = 1;
const STRINGS = ["jobName", "printerID"] as const;
const NUMBERS: Readonly<Record<string, number>> = {
  outputType: 0,
  orientation: 0,
  duplex: DUPLEX_LONG_EDGE,
};
const SIZE_WORDS = 2;

/** UIPrintInfo: the settings of a print job, which round trip through a dictionary. */
export function installPrintInfo(ctx: UiContext): void {
  const { method, hostClass, stored, names, send } = ctx;
  hostClass(INFO, "NSObject");
  stored.install(INFO, [
    ...STRINGS.map((name) => ({ kind: "object", name, copy: true }) as const),
    ...Object.entries(NUMBERS).map(
      ([name, fallback]) => ({ kind: "word", name, fallback }) as const,
    ),
  ]);
  method(INFO, false, "init", (self) => self);
  method(INFO, false, "initWithCoder:", (self) => self);
  method(INFO, false, "dealloc", (self) => ctx.deallocObject(self));
  const create = () => ctx.autorelease(ctx.alloc(classPointer(names, INFO)));
  method(INFO, true, "printInfo", create);
  method(INFO, true, "printInfoWithDictionary:", async (_self, args) => {
    const info = create();
    const dictionary = args(Argument.First);
    if (!dictionary) return info;
    for (const name of [...STRINGS, ...Object.keys(NUMBERS)]) {
      const value = Number(await send(dictionary, "objectForKey:", [ctx.string(name)]));
      if (!value) continue;
      if (name === "jobName" || name === "printerID") await stored.hold(info, name, value);
      else stored.set(info, name, Number(await send(value, "integerValue")));
    }
    return info;
  });
  method(INFO, false, "dictionaryRepresentation", async (self) => {
    const entries: [string, number][] = [];
    for (const name of STRINGS) {
      const value = stored.get(self, name);
      if (value) entries.push([name, value]);
    }
    for (const [name, fallback] of Object.entries(NUMBERS))
      entries.push([
        name,
        Number(
          await send(classPointer(names, "NSNumber"), "numberWithInteger:", [
            stored.get(self, name, fallback),
          ]),
        ),
      ]);
    return send(classPointer(names, "NSDictionary"), "dictionaryWithObjects:forKeys:", [
      ctx.collections.array(entries.map(([, value]) => value)),
      ctx.collections.array(entries.map(([name]) => ctx.string(name))),
    ]);
  });
}

/** UIPrintPaper: a paper the printer offers. No printer exists, so no paper is ever offered. */
export function installPrintPaper(ctx: UiContext): void {
  const { method, hostClass, stored } = ctx;
  hostClass(PAPER, "NSObject");
  stored.install(PAPER, [
    { kind: "floats", name: "paperSize", fallback: [0, 0], setters: [] },
    { kind: "floats", name: "printableRect", fallback: [0, 0, 0, 0], setters: [] },
    { kind: "floats", name: "printRect", fallback: [0, 0, 0, 0], setters: [] },
  ]);
  method(PAPER, false, "dealloc", (self) => ctx.deallocObject(self));
  method(PAPER, true, "bestPaperForPageSize:withPapersFromArray:", async (_self, args) => {
    const [width, height] = [args(Argument.First), args(Argument.Second)].map(floatFromBits);
    const papers = args(Argument.Third) ? ctx.collections.items(args(Argument.Third)) : [];
    let best = 0;
    let bestArea = Infinity;
    for (const paper of papers) {
      const [paperWidth = 0, paperHeight = 0] = (
        await ctx.sendStructure(paper, "paperSize", [], SIZE_WORDS)
      ).map(floatFromBits);
      const area = paperWidth * paperHeight;
      if (paperWidth >= (width ?? 0) && paperHeight >= (height ?? 0) && area < bestArea) {
        best = paper;
        bestArea = area;
      }
    }
    return best;
  });
}
