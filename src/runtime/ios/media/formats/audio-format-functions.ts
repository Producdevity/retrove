import {
  ASBD_BYTES,
  bytesView,
  LINEAR_PCM,
  readDescription,
  tag,
} from "../../../audio/files/audio-file-format";
import { formatListItem } from "../../../audio/files/stream/stream-properties";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import type { Argument as Arguments } from "../../libc/float-words";
import type { MediaHost } from "../objects/media-host";
import { store } from "../objects/media-host";
import { MediaType, sameBytes } from "./format-descriptions";
import type { AudioParts, FormatDescriptions, Stored } from "./format-descriptions";
import { deliver } from "./format-functions";

const CreateWord = {
  Description: 1,
  LayoutSize: 2,
  Layout: 3,
  CookieSize: 4,
  Cookie: 5,
  Extensions: 6,
  Result: 7,
} as const;
const EqualWord = { Second: 1, Mask: 2, Result: 3 } as const;
/** CMAudioFormatDescriptionMask. */
const Mask = { Description: 1, Cookie: 2, Layout: 4, Extensions: 8 } as const;
const LAYOUT_TAG_AT = 40;
/** AudioChannelLayoutTags that point to a bitmap or to descriptions instead of naming a layout. */
const UseDescriptions = 0;
const UseBitmap = 0x10000;
/** What AudioQueue and AudioConverter here can decode. */
const DECODABLE: readonly number[] = [LINEAR_PCM, tag("ima4")];

/** The one AudioFormatListItem of a description, with the tag of its layout when it names one. */
function listItem(description: Uint8Array, layout: Uint8Array | undefined): Uint8Array {
  const item = formatListItem(readDescription(description));
  if (!layout) return item;
  const named = bytesView(layout).getUint32(0, true);
  if (named !== UseDescriptions && named !== UseBitmap)
    bytesView(item).setUint32(LAYOUT_TAG_AT, named, true);
  return item;
}

/** The CMAudioFormatDescription functions. */
export function audioFormatFunctions(
  host: MediaHost,
  formats: FormatDescriptions,
): Record<string, CoreFoundationFunction> {
  const { cpu } = host;
  const part = (address: number, size: number): Stored | undefined =>
    address && size ? formats.keep(cpu.read(address, size)) : undefined;
  const audio = (a: Arguments): AudioParts | undefined => formats.get(a(0))?.audio;
  /** The address of a part, with its size where the second argument asks for it. */
  const sized =
    (name: "layout" | "cookie" | "formatList"): CoreFoundationFunction =>
    (a) => {
      const stored = audio(a)?.[name];
      store(host, a(1), stored?.bytes.length ?? 0);
      return stored?.address ?? 0;
    };
  return {
    _CMAudioFormatDescriptionCreate: (a) =>
      deliver(host, a(0), a(CreateWord.Result), () => {
        if (!a(CreateWord.Description)) return 0;
        const description = cpu.read(a(CreateWord.Description), ASBD_BYTES),
          layout = part(a(CreateWord.Layout), a(CreateWord.LayoutSize));
        return formats.create(
          MediaType.Audio,
          readDescription(description).format,
          a(CreateWord.Extensions),
          {
            width: 0,
            height: 0,
            audio: {
              description: formats.keep(description),
              formatList: formats.keep(listItem(description, layout?.bytes)),
              layout,
              cookie: part(a(CreateWord.Cookie), a(CreateWord.CookieSize)),
            },
          },
        );
      }),
    _CMAudioFormatDescriptionGetStreamBasicDescription: (a) => audio(a)?.description.address ?? 0,
    _CMAudioFormatDescriptionGetMagicCookie: sized("cookie"),
    _CMAudioFormatDescriptionGetChannelLayout: sized("layout"),
    _CMAudioFormatDescriptionGetFormatList: sized("formatList"),
    _CMAudioFormatDescriptionGetRichestDecodableFormat: (a) =>
      DECODABLE.includes(formats.get(a(0))?.subType ?? 0) ? (audio(a)?.formatList.address ?? 0) : 0,
    _CMAudioFormatDescriptionGetMostCompatibleFormat: (a) => audio(a)?.formatList.address ?? 0,
    _CMAudioFormatDescriptionEqual: async (a) => {
      const second = a(EqualWord.Second),
        [left, right] = [audio(a), formats.get(second)?.audio],
        wanted = a(EqualWord.Mask);
      if (!left || !right) {
        store(host, a(EqualWord.Result), 0);
        return 0;
      }
      const equal =
        wanted &
        ((sameBytes(left.description, right.description) ? Mask.Description : 0) |
          (sameBytes(left.cookie, right.cookie) ? Mask.Cookie : 0) |
          (sameBytes(left.layout, right.layout) ? Mask.Layout : 0) |
          ((await formats.sameExtensions(a(0), second)) ? Mask.Extensions : 0));
      store(host, a(EqualWord.Result), equal);
      return Number(equal === wanted);
    },
  };
}
