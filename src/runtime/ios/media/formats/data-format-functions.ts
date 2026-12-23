import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { CoreMediaSymbols as Symbols } from "../core-media-symbols";
import { timeBytes } from "../core-media-time";
import { numberIn, textEntries } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { isNumeric } from "../time/arithmetic";
import { TIME_WORDS, timeArgument } from "../time/functions";
import { INVALID } from "../time/rational";
import { FormatStatus, MediaType } from "./format-descriptions";
import type { FormatDescriptions } from "./format-descriptions";
import { deliver } from "./format-functions";

const KEY_TABLE = Symbols._kCMFormatDescriptionExtensionKey_MetadataKeyTable;
const LOCAL_ID = Symbols._kCMMetadataFormatDescriptionKey_LocalID;
const DURATION_WORD = 2;
const TimeCodeWord = { Type: 1, Duration: DURATION_WORD } as const;
/** The words behind the frame duration. */
const TailWord = { Quanta: 0, Flags: 1, Extensions: 2, Result: 3 } as const;
const TAIL_AT = DURATION_WORD + TIME_WORDS;

export function timeCodeFunctions(
  host: MediaHost,
  formats: FormatDescriptions,
): Record<string, CoreFoundationFunction> {
  return {
    _CMTimeCodeFormatDescriptionCreate: (a) => {
      const frameDuration = timeArgument(a, TimeCodeWord.Duration),
        frameQuanta = a(TAIL_AT + TailWord.Quanta);
      if (!isNumeric(frameDuration) || !frameQuanta) return FormatStatus.InvalidParameter;
      return deliver(host, a(0), a(TAIL_AT + TailWord.Result), () =>
        formats.create(MediaType.TimeCode, a(TimeCodeWord.Type), a(TAIL_AT + TailWord.Extensions), {
          width: 0,
          height: 0,
          timeCode: { frameDuration, frameQuanta, flags: a(TAIL_AT + TailWord.Flags) },
        }),
      );
    },
    _CMTimeCodeFormatDescriptionGetFrameDuration: (a) => {
      const duration = formats.get(a(1))?.timeCode?.frameDuration ?? INVALID;
      host.cpu.write(a(0), timeBytes(duration));
      return a(0);
    },
    _CMTimeCodeFormatDescriptionGetFrameQuanta: (a) =>
      formats.get(a(0))?.timeCode?.frameQuanta ?? 0,
    _CMTimeCodeFormatDescriptionGetTimeCodeFlags: (a) => formats.get(a(0))?.timeCode?.flags ?? 0,
  };
}

/** Metadata descriptions list the keys that samples refer to by a local number. */
export function metadataFormatFunctions(
  host: MediaHost,
  formats: FormatDescriptions,
): Record<string, CoreFoundationFunction> {
  const localId = (key: number): number | undefined => {
    const id = numberIn(host, textEntries(host, key).get(LOCAL_ID));
    return id === undefined ? undefined : Number(id) >>> 0;
  };
  /** Copies the keys and numbers the ones that came without a local id. */
  const keyTable = (keys: readonly number[]): Record<string, unknown>[] | undefined => {
    const taken = new Set(keys.map(localId)),
      table: Record<string, unknown>[] = [];
    let next = 1;
    for (const key of keys) {
      const entries = textEntries(host, key);
      if (
        !entries.has(Symbols._kCMMetadataFormatDescriptionKey_Namespace) ||
        !entries.has(Symbols._kCMMetadataFormatDescriptionKey_Value)
      )
        return undefined;
      while (taken.has(next)) next++;
      const id = localId(key) ?? next++;
      table.push({
        ...Object.fromEntries(
          [...entries].map(([name, value]) => [name, host.foundation.plist(value)]),
        ),
        [LOCAL_ID]: id,
      });
    }
    return table;
  };
  return {
    _CMMetadataFormatDescriptionCreateWithKeys: (a) => {
      const keys = a(Argument.Third);
      if (keys && !host.isKind(keys, "NSArray")) return FormatStatus.InvalidParameter;
      const table = keyTable(keys ? host.items(keys) : []);
      if (!table) return FormatStatus.InvalidParameter;
      return deliver(host, a(0), a(Argument.Fourth), () =>
        formats.create(
          MediaType.Metadata,
          a(Argument.Second),
          keys ? host.foundation.property({ [KEY_TABLE]: table }) : 0,
        ),
      );
    },
    _CMMetadataFormatDescriptionGetKeyWithLocalID: (a) => {
      const table = formats.extension(a(0), KEY_TABLE);
      return (table ? host.items(table) : []).find((key) => localId(key) === a(1) >>> 0) ?? 0;
    },
  };
}
