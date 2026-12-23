import type { CoreGraphics } from "../../graphics/core-graphics/coregraphics";
import type { Face } from "../../graphics/core-text/faces";
import type { CtFont } from "../../graphics/core-text/fonts";
import type { CoreTextAccess } from "../../graphics/core-text/index";
import { WORD_BYTES } from "../abi/scalars";
import type { FrameworkHost } from "../frameworks/framework";
import type { ServiceHost } from "../services/host";
import { DescriptorKey } from "../uikit/font-attributes";
import type { FontAttributes, FontDescriptors } from "../uikit/font-descriptors";

/** What the rarely used CoreText functions share. */
export interface CoreTextExtras {
  readonly service: ServiceHost;
  readonly descriptors: FontDescriptors;
  readonly items: (array: number) => number[];
  readonly graphics: () => CoreGraphics;
  readonly access: () => CoreTextAccess;
  readonly font: (pointer: number) => CtFont | undefined;
  readonly read: (address: number) => number;
  readonly write: (address: number, value: number) => void;
  readonly call: (code: number, args: number[]) => Promise<unknown>;
  /** Calls a CoreFoundation function. */
  readonly foundation: (name: string, ...args: number[]) => unknown;
  readonly loadClass: (name: string) => Promise<number>;
  readonly send: (self: number, selector: string, ...args: number[]) => Promise<number>;
  /** An autoreleased array of descriptors that name faces of a size. */
  describe(faces: readonly Face[], attributes?: FontAttributes): Promise<number>;
}

export function coreTextExtras({ core, service, foundation }: FrameworkHost): CoreTextExtras {
  const { memory, ownership, guest, late } = core,
    { input, cf } = foundation;
  const graphics = () => {
    if (!ownership.coreGraphics) throw new Error("CoreText needs CoreGraphics.");
    return ownership.coreGraphics;
  };
  const access = () => {
    const text = graphics().coreText;
    if (!text) throw new Error("CoreText is not available.");
    return text;
  };
  const { descriptors } = input.fonts;
  return {
    ...{ service, descriptors, graphics, access, read: memory.read, write: memory.write },
    items: input.items,
    font: (pointer) => access().tables.fonts.get(pointer),
    call: (code, args) => Promise.resolve(guest.callGuest(code, args)),
    foundation: (name, ...args) => cf.funcs[name]?.((index) => args[index] ?? 0),
    loadClass: async (name) => (await late.bindings.classNamed?.(name)) ?? 0,
    send: async (self, selector, ...args) => Number(await service.send(self, selector, args)),
    async describe(faces, attributes = new Map()) {
      const made: number[] = [];
      for (const face of faces)
        made.push(await descriptors.make(new Map([...attributes, ...faceName(service, face)])));
      return service.array(made);
    },
  };
}
const faceName = (service: ServiceHost, face: Face) =>
  [
    [DescriptorKey.Name, service.string(face.postScript)],
    [DescriptorKey.Family, service.string(face.family)],
  ] as const;

/** The first glyph and the count of a string of units a file covers, by stretches. */
export function coveredRanges({ glyphs }: Pick<Face, "glyphs">): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (let code = 0; code < UNICODE_END; code++) {
    if (!glyphs.glyph(code)) continue;
    const last = ranges.at(-1);
    if (last && last[0] + last[1] === code) last[1]++;
    else ranges.push([code, 1]);
  }
  return ranges;
}
const UNICODE_END = 0x3_0000;
/** Reads consecutive guest words. */
export const wordsAt = (
  { read }: Pick<CoreTextExtras, "read">,
  address: number,
  count: number,
): number[] => Array.from({ length: count }, (_, index) => read(address + index * WORD_BYTES));
