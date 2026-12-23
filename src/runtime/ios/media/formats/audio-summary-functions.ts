import { listItem } from "./audio-format-functions";
import { readDescription, streamDescription } from "../../../audio/files/audio-file-format";
import type { StreamFormat } from "../../../audio/files/audio-file-format";
import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import type { MediaHost } from "../objects/media-host";
import { FormatStatus, MediaType, sameBytes } from "./format-descriptions";
import type { FormatDescriptions, Stored } from "./format-descriptions";
import { deliver } from "./format-functions";

/** CMAudioFormatDescriptionCreateSummary: what several audio descriptions have in common. */
export const audioSummaryFunctions = (
  host: MediaHost,
  formats: FormatDescriptions,
): Record<string, CoreFoundationFunction> => ({
  _CMAudioFormatDescriptionCreateSummary: (a) => {
    const list = a(Argument.Second),
      pointers = list && host.isKind(list, "NSArray") ? host.items(list) : [],
      parts = pointers.map((pointer) => formats.get(pointer)?.audio),
      known = parts.filter((part) => part !== undefined),
      [first] = known;
    if (!first || known.length < parts.length) return FormatStatus.InvalidParameter;
    const descriptions = known.map(({ description }) => readDescription(description.bytes));
    const shared = (field: keyof StreamFormat): number => {
      const [value = 0, ...others] = descriptions.map((description) => description[field]);
      return others.every((other) => other === value) ? value : 0;
    };
    const common = (part: "layout" | "cookie"): Stored | undefined => {
      const same = known.every((other) => sameBytes(other[part], first[part]));
      return same && first[part] ? formats.keep(first[part].bytes) : undefined;
    };
    return deliver(host, a(0), a(Argument.Fourth), () => {
      const description = streamDescription({
          format: shared("format"),
          rate: shared("rate"),
          flags: shared("flags"),
          packetBytes: shared("packetBytes"),
          packetFrames: shared("packetFrames"),
          frameBytes: shared("frameBytes"),
          channels: shared("channels"),
          bits: shared("bits"),
        }),
        layout = common("layout");
      return formats.create(MediaType.Audio, shared("format"), 0, {
        width: 0,
        height: 0,
        audio: {
          description: formats.keep(description),
          formatList: formats.keep(listItem(description, layout?.bytes)),
          layout,
          cookie: common("cookie"),
        },
      });
    });
  },
});
