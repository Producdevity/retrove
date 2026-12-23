import type { MediaHost } from "../objects/media-host";
import { textEntries } from "../objects/media-host";
import type { Time } from "../time/rational";
import { MediaObjects } from "../objects/media-objects";
import { tag } from "../../../audio/files/audio-file-format";

export const FormatStatus = {
  Ok: 0,
  InvalidParameter: -12710,
  AllocationFailed: -12711,
  ValueNotAvailable: -12718,
} as const;
/** CMMediaType. */
export const MediaType = {
  Video: tag("vide"),
  Audio: tag("soun"),
  Muxed: tag("muxx"),
  TimeCode: tag("tmcd"),
  Metadata: tag("meta"),
} as const;
const VERBATIM_KEYS = ["VerbatimSampleDescription", "VerbatimISOSampleEntry"];
const ATOMS_KEY = "SampleDescriptionExtensionAtoms";
const CODE_BYTES = Array.from({ length: 4 }, (_, index) => index);
const BITS_PER_BYTE = 8;
const BYTE = 0xff;

/** Memory in the guest that lives as long as its format description. */
export interface Stored {
  readonly address: number;
  readonly bytes: Uint8Array;
}
/** The parts of an audio description; a part that was not given is absent. */
export interface AudioParts {
  readonly description: Stored;
  readonly formatList: Stored;
  readonly layout?: Stored | undefined;
  readonly cookie?: Stored | undefined;
}
/** What a time code description says about its samples. */
export interface TimeCode {
  readonly frameDuration: Time;
  readonly frameQuanta: number;
  readonly flags: number;
}
export interface FormatDescription {
  readonly mediaType: number;
  readonly subType: number;
  /** An immutable property-list dictionary, or zero. */
  readonly extensions: number;
  readonly width: number;
  readonly height: number;
  readonly audio?: AudioParts | undefined;
  readonly timeCode?: TimeCode | undefined;
}
type Details = Pick<FormatDescription, "width" | "height" | "audio" | "timeCode">;
interface Ignored {
  readonly keys: readonly string[];
  readonly atoms: readonly string[];
}
const NOTHING_IGNORED: Ignored = { keys: [], atoms: [] };

export const fourCode = (code: number): string =>
  String.fromCharCode(
    ...CODE_BYTES.map(
      (index) => (code >>> ((CODE_BYTES.length - 1 - index) * BITS_PER_BYTE)) & BYTE,
    ),
  );
const storedParts = (audio: AudioParts | undefined): (Stored | undefined)[] => [
  audio?.description,
  audio?.formatList,
  audio?.layout,
  audio?.cookie,
];
export const sameBytes = (left: Stored | undefined, right: Stored | undefined): boolean =>
  left?.bytes.length === right?.bytes.length &&
  (left?.bytes.every((byte, index) => byte === right?.bytes[index]) ?? true);

const sameTimeCode = (left: TimeCode | undefined, right: TimeCode | undefined): boolean =>
  left?.frameQuanta === right?.frameQuanta &&
  left?.flags === right?.flags &&
  left?.frameDuration.value === right?.frameDuration.value &&
  left?.frameDuration.timescale === right?.frameDuration.timescale;

/** CMFormatDescription: the immutable description of the samples of one media stream. */
export class FormatDescriptions {
  private readonly objects: MediaObjects<FormatDescription>;
  constructor(private readonly host: MediaHost) {
    this.objects = new MediaObjects<FormatDescription>(host, "CMFormatDescription", {
      dispose: async ({ extensions, audio }) => {
        if (extensions) await host.release(extensions);
        this.free(audio);
      },
      describe: ({ mediaType, subType }) =>
        `CMFormatDescription mediaType:'${fourCode(mediaType)}' mediaSubType:'${fourCode(subType)}'`,
    });
    host.method("CMFormatDescription", false, "isEqual:", async (self, a) =>
      Number(await this.equal(self, a(0))),
    );
  }
  /** A new description with its own copy of the extensions, zero when they are no property list. */
  create(
    mediaType: number,
    subType: number,
    extensions: number,
    details: Details = { width: 0, height: 0 },
  ): number {
    const copy = this.copyExtensions(extensions);
    if (copy === undefined) {
      this.free(details.audio);
      return 0;
    }
    return this.objects.create({ mediaType, subType, extensions: copy, ...details });
  }
  get(pointer: number): FormatDescription | undefined {
    return this.objects.get(pointer);
  }
  /** The value of an extension by the text of its key, zero when there is none. */
  extension(pointer: number, key: string): number {
    return textEntries(this.host, this.get(pointer)?.extensions ?? 0).get(key) ?? 0;
  }
  /** Copies bytes to guest memory for a part of a description. */
  keep(bytes: Uint8Array): Stored {
    const address = this.host.heap.alloc(bytes.length);
    this.host.cpu.write(address, bytes);
    return { address, bytes };
  }
  async equal(first: number, second: number, ignored: Ignored = NOTHING_IGNORED): Promise<boolean> {
    if (first === second) return true;
    const [left, right] = [this.get(first), this.get(second)];
    if (!left || !right) return false;
    const [leftParts, rightParts] = [storedParts(left.audio), storedParts(right.audio)];
    return (
      left.mediaType === right.mediaType &&
      left.subType === right.subType &&
      left.width === right.width &&
      left.height === right.height &&
      sameTimeCode(left.timeCode, right.timeCode) &&
      leftParts.every((part, index) => sameBytes(part, rightParts[index])) &&
      (await this.sameExtensions(first, second, ignored))
    );
  }
  async sameExtensions(first: number, second: number, ignored = NOTHING_IGNORED): Promise<boolean> {
    const { keys, atoms } = ignored,
      skipped = keys.length || atoms.length ? [...keys, ...VERBATIM_KEYS] : [];
    const entries = (pointer: number) => textEntries(this.host, this.get(pointer)?.extensions ?? 0);
    return this.sameEntries(entries(first), entries(second), skipped, (key, left, right) =>
      key === ATOMS_KEY && atoms.length
        ? this.sameEntries(textEntries(this.host, left), textEntries(this.host, right), atoms)
        : this.sameValue(left, right),
    );
  }
  async sameValue(left: number, right: number): Promise<boolean> {
    const { host } = this;
    if (left === right) return true;
    if (!left || !right) return false;
    return Boolean(
      await (host.equal ? host.equal(left, right) : host.send(left, "isEqual:", [right])),
    );
  }
  private free(audio: AudioParts | undefined): void {
    for (const part of storedParts(audio)) if (part) this.host.heap.free(part.address);
  }
  private async sameEntries(
    left: Map<string, number>,
    right: Map<string, number>,
    skipped: readonly string[],
    same = (_key: string, first: number, second: number) => this.sameValue(first, second),
  ): Promise<boolean> {
    for (const key of new Set([...left.keys(), ...right.keys()])) {
      if (skipped.includes(key)) continue;
      const [first, second] = [left.get(key), right.get(key)];
      if (!first || !second || !(await same(key, first, second))) return false;
    }
    return true;
  }
  private copyExtensions(extensions: number): number | undefined {
    const { host } = this;
    if (!extensions) return 0;
    if (!host.isKind(extensions, "NSDictionary")) return undefined;
    try {
      return host.retain(host.foundation.property(host.foundation.plist(extensions)));
    } catch {
      return undefined;
    }
  }
}
