import { CoreVideoSymbols } from "../core-video-symbols";
import type { MediaHost } from "../objects/media-host";
import { writeFloats } from "../objects/media-host";
import type { FormatDescriptions } from "./format-descriptions";
import { apertureOf, apertureRect, pixelAspect } from "./image-geometry";

const APERTURE = CoreVideoSymbols._kCVImageBufferCleanApertureKey;
const ASPECT = CoreVideoSymbols._kCVImageBufferPixelAspectRatioKey;
const NO_SIZE = { width: 0, height: 0 };
/** What CMVideoFormatDescriptionGetExtensionKeysCommonWithImageBuffers documents, in its order. */
export const COMMON_KEYS: readonly string[] = [
  APERTURE,
  CoreVideoSymbols._kCVImageBufferFieldCountKey,
  CoreVideoSymbols._kCVImageBufferFieldDetailKey,
  ASPECT,
  CoreVideoSymbols._kCVImageBufferColorPrimariesKey,
  CoreVideoSymbols._kCVImageBufferTransferFunctionKey,
  CoreVideoSymbols._kCVImageBufferGammaLevelKey,
  CoreVideoSymbols._kCVImageBufferYCbCrMatrixKey,
  CoreVideoSymbols._kCVImageBufferICCProfileKey,
  CoreVideoSymbols._kCVImageBufferChromaLocationTopFieldKey,
  CoreVideoSymbols._kCVImageBufferChromaLocationBottomFieldKey,
];

/** The sizes of a video format description after its aperture and pixel shape. */
export class VideoFormats {
  private keys = 0;
  constructor(
    private readonly host: MediaHost,
    private readonly formats: FormatDescriptions,
  ) {}

  writePresentation(result: number, format: number, square: boolean, clean: boolean): void {
    const size = this.formats.get(format) ?? NO_SIZE,
      shown = clean ? apertureOf(this.host, this.formats.extension(format, APERTURE), size) : size,
      aspect = square ? pixelAspect(this.host, this.formats.extension(format, ASPECT)) : 1;
    writeFloats(this.host, result, [shown.width * aspect, shown.height]);
  }
  writeAperture(result: number, format: number, fromTop: boolean): void {
    const size = this.formats.get(format) ?? NO_SIZE,
      aperture = apertureOf(this.host, this.formats.extension(format, APERTURE), size);
    writeFloats(this.host, result, apertureRect(aperture, size, fromTop));
  }
  /** One array for the lifetime of the app, which the caller does not own. */
  commonKeys(): number {
    this.keys ||= this.host.array(COMMON_KEYS.map((key) => this.host.makeString(key)));
    return this.keys;
  }
}
