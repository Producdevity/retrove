import {
  formatListItem,
  readDescription,
  streamDescription,
  tag,
} from "../../../audio/files/audio-file-format";
import type { StreamFormat } from "../../../audio/files/audio-file-format";
import { CoreMediaSymbols } from "../../media/core-media-symbols";
import { CoreVideoSymbols } from "../../media/core-video-symbols";
import { MediaType } from "../../media/formats/format-descriptions";
import type { MediaParts } from "../../media/media-functions";
import { AttachmentMode } from "../../media/objects/attachments";
import { allocateBuffer } from "../../media/pixels/create-buffers";
import { readAttributes } from "../../media/pixels/buffer-attributes";
import type { BufferAttributes } from "../../media/pixels/buffer-attributes";
import { pixelFormatOf } from "../../media/pixels/pixel-formats";
import type { Samples } from "../../media/samples/sample-buffers";
import { INVALID } from "../../media/time/rational";
import type { Time } from "../../media/time/rational";
import { AvError } from "../constants";
import type { MovieTrack } from "../container/movie";
import { MediaFailure } from "../element";
import { visualBoxes, visualSize } from "../frames/codec";
import { picturePlanes } from "../frames/pixels";
import type { PictureCanvas, PixelPlanes } from "../frames/pixels";
import type { Picture } from "../frames/picture";
import { ticks } from "../timeline/timeline";

const ATOMS = CoreMediaSymbols._kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms;
const NOT_SYNC = "NotSync";
const MATRIX_KEY = CoreVideoSymbols._kCVImageBufferYCbCrMatrixKey;
const MATRIX_VALUES = {
  "601": CoreVideoSymbols._kCVImageBufferYCbCrMatrix_ITU_R_601_4,
  "709": CoreVideoSymbols._kCVImageBufferYCbCrMatrix_ITU_R_709_2,
} as const;
const NO_CALLBACK = { target: 0, context: 0 } as const;
const NO_MEMORY = "The app has no memory left for media samples";

export interface PictureSize {
  readonly width: number;
  readonly height: number;
}
/** The pixel buffers an output makes. */
export interface PictureFormat {
  readonly code: number;
  /** The size of the picture unless it is given. */
  readonly width: number | undefined;
  readonly height: number | undefined;
  readonly attributes: BufferAttributes;
}
/** Some sound with the format description that the caller holds. */
export interface SoundSamples {
  readonly description: number;
  readonly format: StreamFormat;
  readonly bytes: Uint8Array;
  readonly presentation: Time;
  /** Frames of uncompressed sound, or the sizes of packets. */
  readonly samples: number | readonly number[];
}

/** Makes the CoreMedia objects that readers and outputs hand to an app, which then owns them. */
export class SampleMaker {
  constructor(
    readonly media: MediaParts,
    private readonly canvas: PictureCanvas,
  ) {}

  soundDescription(format: StreamFormat, cookie?: Uint8Array): number {
    const { formats } = this.media,
      description = streamDescription(format);
    return formats.create(MediaType.Audio, format.format, 0, {
      width: 0,
      height: 0,
      audio: {
        description: formats.keep(description),
        formatList: formats.keep(formatListItem(readDescription(description))),
        cookie: cookie && formats.keep(cookie),
      },
    });
  }
  /** The description of a compressed video track, with its decoder settings as atoms. */
  videoDescription(track: MovieTrack): number {
    const { host, formats } = this.media,
      atoms = Object.fromEntries(
        [...visualBoxes(track)].map(([name, body]) => [name, Uint8Array.from(body)]),
      ),
      extensions = host.foundation.property({ [ATOMS]: atoms });
    return formats.create(
      MediaType.Video,
      tag(track.description.name),
      extensions,
      visualSize(track),
    );
  }

  async sound(sound: SoundSamples): Promise<number> {
    const { samples, format, presentation, description } = sound,
      frames = format.packetFrames,
      packets = typeof samples !== "number";
    const planar = !packets && format.frameBytes * samples < sound.bytes.length;
    return this.#block(sound.bytes, {
      format: description,
      count: packets ? samples.length : samples,
      timings: [
        { duration: ticks(frames, Math.round(format.rate)), presentation, decode: INVALID },
      ],
      sizes: packets ? samples : planar ? [] : [format.frameBytes],
    });
  }
  /** One compressed picture. */
  async videoPacket(
    description: number,
    bytes: Uint8Array,
    timing: Samples["timings"][number],
    key: boolean,
  ): Promise<number> {
    const { host, samples } = this.media,
      buffer = await this.#block(bytes, {
        format: description,
        count: 1,
        timings: [timing],
        sizes: [bytes.length],
      });
    if (key) return buffer;
    const [dictionary] = host.items(await samples.sampleAttachments(buffer, true));
    await host.send(dictionary ?? 0, "setObject:forKey:", [
      host.foundation.number(true),
      host.autorelease(host.makeString(NOT_SYNC)),
    ]);
    return buffer;
  }
  async picture(image: number, presentation: Time, duration: Time): Promise<number> {
    const { host, samples, formats, images } = this.media,
      buffer = images.pixels.get(image),
      { width = 0, height = 0 } = buffer ?? {},
      named = images.attachments.named(image, MATRIX_KEY);
    const extensions = named ? host.foundation.property({ [MATRIX_KEY]: host.text(named) }) : 0,
      description = formats.create(MediaType.Video, buffer?.format.code ?? 0, extensions, {
        width,
        height,
      });
    const made = samples.create({
      data: 0,
      image,
      format: description,
      count: 1,
      timings: [{ duration, presentation, decode: INVALID }],
      sizes: [],
      ready: true,
      makeReady: NO_CALLBACK,
    });
    await host.release(description);
    return made;
  }

  /** Copies a picture to a new CVPixelBuffer. */
  async pixels(picture: Picture, format: PictureFormat): Promise<number> {
    const { code, attributes } = format,
      size = {
        width: format.width ?? (picture.stored ?? picture).width,
        height: format.height ?? (picture.stored ?? picture).height,
      };
    return this.fill(code, size, attributes, (strides) =>
      picturePlanes(picture, { code, ...size, strides }, this.canvas),
    );
  }
  /** A new CVPixelBuffer with what `planes` gives for the bytes of its rows. */
  async fill(
    code: number,
    size: PictureSize,
    attributes: BufferAttributes,
    planes: (strides: readonly number[]) => Promise<PixelPlanes>,
  ): Promise<number> {
    const { host, images } = this.media,
      format = pixelFormatOf(code),
      buffer = format && (await allocateBuffer(host, format, size, attributes));
    if (!buffer || buffer === "too large") throw new MediaFailure(AvError.OutOfMemory, NO_MEMORY);
    const pointer = images.pixels.create(buffer);
    const filled = await planes(buffer.planes.map(({ bytesPerRow }) => bytesPerRow));
    buffer.planes.forEach(({ address }, index) => {
      const bytes = filled.planes[index];
      if (bytes) host.cpu.write(address, bytes);
    });
    if (filled.matrix) {
      const [key, value] = [MATRIX_KEY, MATRIX_VALUES[filled.matrix]].map((text) =>
        host.makeString(text),
      );
      await images.attachments.set(pointer, key ?? 0, value ?? 0, AttachmentMode.ShouldPropagate);
      await host.release(key ?? 0);
      await host.release(value ?? 0);
    }
    return pointer;
  }
  /** The attributes of a dictionary, or those of an empty one. */
  attributes(dictionary: number): BufferAttributes | undefined {
    return readAttributes(this.media.host, dictionary);
  }

  async #block(
    bytes: Uint8Array,
    samples: Pick<Samples, "format" | "count" | "timings" | "sizes">,
  ): Promise<number> {
    const { host, blocks } = this.media,
      data = await blocks.copyOf(bytes, host.defaultAllocator());
    if (!data) throw new MediaFailure(AvError.OutOfMemory, NO_MEMORY);
    const made = this.media.samples.create({
      ...samples,
      data,
      image: 0,
      ready: true,
      makeReady: NO_CALLBACK,
    });
    await host.release(data);
    return made;
  }
}
