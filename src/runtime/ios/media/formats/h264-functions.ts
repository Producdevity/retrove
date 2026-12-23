import { tag } from "../../../audio/files/audio-file-format";
import { WORD_BYTES } from "../../abi/scalars";
import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { CoreMediaSymbols as Symbols } from "../core-media-symbols";
import { store, textEntries } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { buildConfiguration, readConfiguration } from "./avc-configuration";
import { FormatStatus, MediaType } from "./format-descriptions";
import type { FormatDescriptions } from "./format-descriptions";
import { deliver } from "./format-functions";
import type { Sequence } from "./h264-sequence";
import tables from "./h264-tables.json";

const H264 = tag("avc1");
const AVC_ATOM = "avcC";
const LENGTH_SIZES: readonly number[] = tables.lengthSizes;
const CreateWord = { Count: 1, Pointers: 2, Sizes: 3, LengthSize: 4, Result: 5 } as const;
/** Names for the codes of the video usability information; other codes have none on iOS 7. */
const PRIMARIES: Readonly<Record<number, string>> = {
  1: Symbols._kCMFormatDescriptionColorPrimaries_ITU_R_709_2,
  5: Symbols._kCMFormatDescriptionColorPrimaries_EBU_3213,
  6: Symbols._kCMFormatDescriptionColorPrimaries_SMPTE_C,
};
const TRANSFERS: Readonly<Record<number, string>> = {
  1: Symbols._kCMFormatDescriptionTransferFunction_ITU_R_709_2,
  6: Symbols._kCMFormatDescriptionTransferFunction_ITU_R_709_2,
  7: Symbols._kCMFormatDescriptionTransferFunction_SMPTE_240M_1995,
};
const MATRICES: Readonly<Record<number, string>> = {
  1: Symbols._kCMFormatDescriptionYCbCrMatrix_ITU_R_709_2,
  5: Symbols._kCMFormatDescriptionYCbCrMatrix_ITU_R_601_4,
  6: Symbols._kCMFormatDescriptionYCbCrMatrix_ITU_R_601_4,
  7: Symbols._kCMFormatDescriptionYCbCrMatrix_SMPTE_240M_1995,
};
const CHROMA_LOCATIONS: readonly string[] = [
  Symbols._kCMFormatDescriptionChromaLocation_Left,
  Symbols._kCMFormatDescriptionChromaLocation_Center,
  Symbols._kCMFormatDescriptionChromaLocation_TopLeft,
  Symbols._kCMFormatDescriptionChromaLocation_Top,
  Symbols._kCMFormatDescriptionChromaLocation_BottomLeft,
  Symbols._kCMFormatDescriptionChromaLocation_Bottom,
];

function extensionsOf(record: Uint8Array, sequence: Sequence): Record<string, unknown> {
  const [top, bottom] = sequence.chromaLocations ?? [0, 0],
    [horizontal, vertical] = sequence.aspect ?? [0, 0],
    [primaries, transfer, matrix] = sequence.colors ?? [0, 0, 0];
  const optional: readonly (readonly [string, unknown])[] = [
    [Symbols._kCMFormatDescriptionExtension_ChromaLocationTopField, CHROMA_LOCATIONS[top]],
    [Symbols._kCMFormatDescriptionExtension_ChromaLocationBottomField, CHROMA_LOCATIONS[bottom]],
    [Symbols._kCMFormatDescriptionExtension_ColorPrimaries, PRIMARIES[primaries]],
    [Symbols._kCMFormatDescriptionExtension_TransferFunction, TRANSFERS[transfer]],
    [Symbols._kCMFormatDescriptionExtension_YCbCrMatrix, MATRICES[matrix]],
    [
      Symbols._kCMFormatDescriptionExtension_PixelAspectRatio,
      horizontal && vertical
        ? {
            [Symbols._kCMFormatDescriptionKey_PixelAspectRatioHorizontalSpacing]: horizontal,
            [Symbols._kCMFormatDescriptionKey_PixelAspectRatioVerticalSpacing]: vertical,
          }
        : undefined,
    ],
  ];
  return {
    [Symbols._kCMFormatDescriptionExtension_FullRangeVideo]: sequence.fullRange ?? false,
    [Symbols._kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms]: {
      [AVC_ATOM]: record,
    },
    ...Object.fromEntries(optional.filter(([, value]) => value !== undefined)),
  };
}

/** The functions between H.264 parameter sets and video format descriptions. */
export function h264Functions(
  host: MediaHost,
  formats: FormatDescriptions,
): Record<string, CoreFoundationFunction> {
  return {
    _CMVideoFormatDescriptionCreateFromH264ParameterSets: (a) => {
      const [count, pointers, sizes, lengthSize] = [
        a(CreateWord.Count),
        a(CreateWord.Pointers),
        a(CreateWord.Sizes),
        a(CreateWord.LengthSize),
      ];
      if (!count || !pointers || !sizes || !LENGTH_SIZES.includes(lengthSize))
        return FormatStatus.InvalidParameter;
      const units = Array.from({ length: count }, (_, index) =>
        host.cpu
          .read(host.read(pointers + index * WORD_BYTES), host.read(sizes + index * WORD_BYTES))
          .slice(),
      );
      const built = buildConfiguration(units, lengthSize);
      if (!built) return FormatStatus.InvalidParameter;
      const { sequence, record } = built;
      return deliver(host, a(0), a(CreateWord.Result), () =>
        formats.create(
          MediaType.Video,
          H264,
          host.foundation.property(extensionsOf(record, sequence)),
          { width: sequence.width, height: sequence.height },
        ),
      );
    },
    _CMVideoFormatDescriptionGetH264ParameterSetAtIndex: async (a) => {
      const [index, pointer, size, count, lengthSize] = [
        a(Argument.Second),
        a(Argument.Third),
        a(Argument.Fourth),
        a(Argument.Fifth),
        a(Argument.Sixth),
      ];
      if (formats.get(a(0))?.subType !== H264) return FormatStatus.InvalidParameter;
      const atoms = formats.extension(
          a(0),
          Symbols._kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms,
        ),
        data = textEntries(host, atoms).get(AVC_ATOM);
      if (!data || !host.isKind(data, "NSData")) return FormatStatus.ValueNotAvailable;
      const bytes = Number(await host.send(data, "bytes")),
        record = host.cpu.read(bytes, Number(await host.send(data, "length"))),
        configuration = readConfiguration(record);
      if (!configuration) return FormatStatus.ValueNotAvailable;
      store(host, count, configuration.sets.length);
      store(host, lengthSize, configuration.lengthSize);
      const set = configuration.sets[index];
      // The counts can be asked for alone.
      if (!set) return pointer || size ? FormatStatus.InvalidParameter : FormatStatus.Ok;
      store(host, pointer, bytes + set.offset);
      store(host, size, set.length);
      return FormatStatus.Ok;
    },
  };
}
