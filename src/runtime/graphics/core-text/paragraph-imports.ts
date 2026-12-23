import type { GuestArguments } from "../../ios/objc/host";
import { WORD_BYTES } from "../../ios/abi/scalars";
import type { Imports } from "../core-graphics/context-calls";
import type { QuartzTable } from "../core-graphics/quartz-table";
import { readWords, storeWords } from "./guest-values";
import type { CoreTextPlatform } from "./host";
import { Specifier, styleValue, type ParagraphStyle } from "./paragraph";

const Setting = { Words: 3 } as const;
const Create = { Settings: 0, Count: 1 } as const;
const Value = { Style: 0, Specifier: 1, Size: 2, Buffer: 3 } as const;
/** The specifiers whose values are a single byte, signed or not. */
const BYTES: ReadonlySet<number> = new Set([Specifier.Alignment, Specifier.LineBreakMode]);
const LAST = Specifier.LineSpacingAdjustment;

/** CTParagraphStyle. */
export function paragraphImports(
  { memory, host }: Pick<CoreTextPlatform, "memory" | "host">,
  styles: QuartzTable<ParagraphStyle>,
): Imports {
  const sizeOf = (specifier: number): number =>
    BYTES.has(specifier) || specifier === Specifier.BaseWritingDirection ? 1 : WORD_BYTES;
  const read = (specifier: number, pointer: number): number => {
    const bytes = memory.read(pointer, sizeOf(specifier)),
      view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (BYTES.has(specifier)) return view.getUint8(0);
    if (specifier === Specifier.BaseWritingDirection) return view.getInt8(0);
    return view.getFloat32(0, true);
  };
  const setting = (words: readonly number[]): Array<readonly [number, number]> => {
    const [specifier = 0, size = 0, pointer = 0] = words;
    if (specifier > LAST || !pointer || size < sizeOf(specifier)) return [];
    if (specifier === Specifier.TabStops) {
      const [stops = 0] = readWords(memory, pointer, 1);
      return stops ? [[specifier, host.retain(stops)]] : [];
    }
    return [[specifier, read(specifier, pointer)]];
  };
  return {
    _CTParagraphStyleCreate: (a: GuestArguments) => {
      const count = a(Create.Settings) ? a(Create.Count) : 0,
        words = readWords(memory, a(Create.Settings), count * Setting.Words);
      const values = Array.from({ length: count }, (_, index) =>
        setting(words.slice(index * Setting.Words, (index + 1) * Setting.Words)),
      );
      return styles.add(new Map(values.flat()));
    },
    _CTParagraphStyleCreateCopy: (a: GuestArguments) => {
      const style = styles.get(a(0));
      if (style) host.retain(style.get(Specifier.TabStops) ?? 0);
      return style ? styles.add(style) : 0;
    },
    _CTParagraphStyleGetValueForSpecifier: (a: GuestArguments) => {
      const style = styles.get(a(Value.Style)),
        specifier = a(Value.Specifier);
      if (!style || specifier > LAST || a(Value.Size) < sizeOf(specifier) || !a(Value.Buffer))
        return 0;
      if (specifier === Specifier.TabStops) {
        const store = (stops: number) => {
          storeWords(memory, a(Value.Buffer), [stops]);
          return 1;
        };
        const own = style.get(specifier);
        return own ? store(own) : host.defaultTabs().then(store);
      }
      const value = styleValue(style, specifier),
        bytes =
          sizeOf(specifier) === 1
            ? Uint8Array.of(value)
            : new Uint8Array(Float32Array.of(value).buffer);
      memory.write(a(Value.Buffer), bytes);
      return 1;
    },
  };
}
