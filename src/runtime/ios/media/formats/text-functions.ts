import { tag } from "../../../audio/files/audio-file-format";
import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { f32 } from "../../libc/float-words";
import { CoreMediaSymbols as Symbols } from "../core-media-symbols";
import { numberIn, store, textEntries, writeFloats } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { FormatStatus } from "./format-descriptions";
import type { FormatDescriptions } from "./format-descriptions";

const QUICKTIME_TEXT = tag("text");
/** The highest color component of 3GPP and of QuickTime text. */
const ColorLimit = { Mobile: 0xff, QuickTime: 0xffff } as const;
const Face = { Bold: 1, Italic: 2, Underline: 4 } as const;
const BYTE = 0xff;
const StyleWord = { Font: 1, Bold: 2, Italic: 3, Underline: 4, Size: 5, Colors: 6 } as const;
const BoxWord = { FromTop: 1, TrackHeight: 2, Result: 3 } as const;

type Fields = (key: string) => number | undefined;

/** Reads the extensions of text descriptions and writes what they hold. */
function textAccess(host: MediaHost, formats: FormatDescriptions) {
  const fields = (dictionary: number): Fields => {
    const entries = textEntries(host, dictionary);
    return (key) => {
      const value = numberIn(host, entries.get(key));
      return value === undefined ? undefined : Number(value);
    };
  };
  const extensions = (format: number) => fields(formats.get(format)?.extensions ?? 0);
  const storeByte = (address: number, value: number) => {
    if (address) host.cpu.write(address, Uint8Array.of(value));
  };
  return { fields, extensions, storeByte };
}

function layoutFunctions(
  host: MediaHost,
  formats: FormatDescriptions,
): Record<string, CoreFoundationFunction> {
  const { fields, extensions, storeByte } = textAccess(host, formats);
  return {
    _CMTextFormatDescriptionGetDisplayFlags: (a) => {
      const flags = extensions(a(0))(Symbols._kCMTextFormatDescriptionExtension_DisplayFlags);
      if (!a(1)) return FormatStatus.InvalidParameter;
      if (flags === undefined) return FormatStatus.ValueNotAvailable;
      host.write(a(1), flags);
      return FormatStatus.Ok;
    },
    _CMTextFormatDescriptionGetJustification: (a) => {
      const field = extensions(a(0)),
        horizontal =
          field(Symbols._kCMTextFormatDescriptionExtension_HorizontalJustification) ??
          field(Symbols._kCMTextFormatDescriptionExtension_TextJustification);
      if (horizontal === undefined) return FormatStatus.ValueNotAvailable;
      storeByte(a(1), horizontal);
      // QuickTime text always starts at the top.
      const vertical = field(Symbols._kCMTextFormatDescriptionExtension_VerticalJustification);
      storeByte(a(Argument.Third), vertical ?? 0);
      return FormatStatus.Ok;
    },
    _CMTextFormatDescriptionGetDefaultTextBox: (a) => {
      const box = formats.extension(
          a(0),
          Symbols._kCMTextFormatDescriptionExtension_DefaultTextBox,
        ),
        field = fields(box),
        edge = (key: string) => field(key) ?? 0;
      if (!a(BoxWord.Result)) return FormatStatus.InvalidParameter;
      if (!box) return FormatStatus.ValueNotAvailable;
      const left = edge(Symbols._kCMTextFormatDescriptionRect_Left),
        top = edge(Symbols._kCMTextFormatDescriptionRect_Top),
        right = edge(Symbols._kCMTextFormatDescriptionRect_Right),
        bottom = edge(Symbols._kCMTextFormatDescriptionRect_Bottom),
        fromTop = (a(BoxWord.FromTop) & BYTE) !== 0;
      writeFloats(host, a(BoxWord.Result), [
        left,
        fromTop ? top : f32(a, BoxWord.TrackHeight) - bottom,
        right - left,
        bottom - top,
      ]);
      return FormatStatus.Ok;
    },
  };
}

function styleFunctions(
  host: MediaHost,
  formats: FormatDescriptions,
): Record<string, CoreFoundationFunction> {
  const { fields, storeByte } = textAccess(host, formats);
  return {
    _CMTextFormatDescriptionGetDefaultStyle: (a) => {
      const style = formats.extension(
          a(0),
          Symbols._kCMTextFormatDescriptionExtension_DefaultStyle,
        ),
        field = fields(style);
      if (!style) return FormatStatus.ValueNotAvailable;
      const face = field(Symbols._kCMTextFormatDescriptionStyle_FontFace) ?? 0,
        font = field(Symbols._kCMTextFormatDescriptionStyle_Font) ?? 0,
        size = field(Symbols._kCMTextFormatDescriptionStyle_FontSize) ?? 0;
      if (a(StyleWord.Font))
        host.cpu.write(a(StyleWord.Font), new Uint8Array(Uint16Array.of(font).buffer));
      storeByte(a(StyleWord.Bold), Number((face & Face.Bold) !== 0));
      storeByte(a(StyleWord.Italic), Number((face & Face.Italic) !== 0));
      storeByte(a(StyleWord.Underline), Number((face & Face.Underline) !== 0));
      if (a(StyleWord.Size)) writeFloats(host, a(StyleWord.Size), [size]);
      if (a(StyleWord.Colors)) {
        const color = fields(
            textEntries(host, style).get(Symbols._kCMTextFormatDescriptionStyle_ForegroundColor) ??
              0,
          ),
          limit =
            formats.get(a(0))?.subType === QUICKTIME_TEXT
              ? ColorLimit.QuickTime
              : ColorLimit.Mobile;
        writeFloats(host, a(StyleWord.Colors), [
          (color(Symbols._kCMTextFormatDescriptionColor_Red) ?? 0) / limit,
          (color(Symbols._kCMTextFormatDescriptionColor_Green) ?? 0) / limit,
          (color(Symbols._kCMTextFormatDescriptionColor_Blue) ?? 0) / limit,
          (color(Symbols._kCMTextFormatDescriptionColor_Alpha) ?? limit) / limit,
        ]);
      }
      return FormatStatus.Ok;
    },
    _CMTextFormatDescriptionGetFontName: (a) => {
      const table = formats.extension(a(0), Symbols._kCMTextFormatDescriptionExtension_FontTable),
        name = textEntries(host, table).get(String(a(1)));
      if (!a(Argument.Third)) return FormatStatus.InvalidParameter;
      if (!name) return FormatStatus.ValueNotAvailable;
      store(host, a(Argument.Third), host.retain(name));
      return FormatStatus.Ok;
    },
  };
}

/** The CMTextFormatDescription functions. */
export const textFormatFunctions = (
  host: MediaHost,
  formats: FormatDescriptions,
): Record<string, CoreFoundationFunction> => ({
  ...layoutFunctions(host, formats),
  ...styleFunctions(host, formats),
});
