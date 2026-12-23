import { read32 } from "../../memory/guest-memory";
import type { GuestMemory } from "../../memory/guest-memory";
import { bytesView } from "../files/audio-file-format";
import type { ToolboxHost } from "../toolbox/host";

/** kMusicEventType_*. */
export const EventType = {
  ExtendedNote: 1,
  Tempo: 3,
  User: 4,
  Meta: 5,
  Note: 6,
  Channel: 7,
  Raw: 8,
  Parameter: 9,
  Preset: 10,
} as const;
const WORD_BYTES = 4;
/** Sizes of the structures, up to their variable part. */
const Bytes = {
  ExtendedNote: 16,
  Tempo: 8,
  Counted: 4,
  Meta: 8,
  Note: 8,
  Channel: 4,
  Parameter: 16,
  Preset: 12,
} as const;
const ExtendedNote = { Duration: 8, Count: 12 } as const;
const Note = { Velocity: 2, Release: 3, Duration: 4 } as const;
const META_COUNT_AT = 4;
const PRESET_AT = 8;

/** The size of the event structure of `type` at `at`, or undefined for an unknown type. */
export function eventBytes(cpu: GuestMemory, type: number, at: number): number | undefined {
  switch (type) {
    case EventType.ExtendedNote:
      return Bytes.ExtendedNote + read32(cpu, at + ExtendedNote.Count) * WORD_BYTES;
    case EventType.Tempo:
      return Bytes.Tempo;
    case EventType.User:
    case EventType.Raw:
      return Bytes.Counted + read32(cpu, at);
    case EventType.Meta:
      return Bytes.Meta + read32(cpu, at + META_COUNT_AT);
    case EventType.Note:
      return Bytes.Note;
    case EventType.Channel:
      return Bytes.Channel;
    case EventType.Parameter:
      return Bytes.Parameter;
    case EventType.Preset:
      return Bytes.Preset;
    default:
      return undefined;
  }
}

/** One event of a track; its data has the layout of the guest's structure for the type. */
export class MusicEvent {
  #address = 0;
  readonly #data: Uint8Array;
  constructor(
    public time: number,
    readonly type: number,
    data: Uint8Array,
  ) {
    this.#data = data.slice();
  }
  get size(): number {
    return this.#data.length;
  }
  /** The guest may have changed the data since it asked for its address. */
  data(cpu: GuestMemory): Uint8Array {
    return this.#address ? cpu.read(this.#address, this.size) : this.#data;
  }
  /** Where the guest can read the data for as long as the event exists. */
  address({ runtime: { cpu, heap } }: ToolboxHost): number {
    if (this.#address) return this.#address;
    this.#address = heap.alloc(Math.max(1, this.size));
    if (this.#address) cpu.write(this.#address, this.#data);
    return this.#address;
  }
  copy(cpu: GuestMemory, time: number): MusicEvent {
    return new MusicEvent(time, this.type, this.data(cpu));
  }
  /** Beats that the event lasts. */
  duration(cpu: GuestMemory): number {
    const view = bytesView(this.data(cpu));
    if (this.type === EventType.Note) return view.getFloat32(Note.Duration, true);
    return this.type === EventType.ExtendedNote ? view.getFloat32(ExtendedNote.Duration, true) : 0;
  }
  /** The object an audio unit preset event refers to. */
  preset(cpu: GuestMemory): number {
    return this.type === EventType.Preset
      ? bytesView(this.data(cpu)).getUint32(PRESET_AT, true)
      : 0;
  }
  free({ runtime }: ToolboxHost): void {
    if (this.#address) runtime.heap.free(this.#address);
    this.#address = 0;
  }
}

/** Adds or gives up the reference an event has to its preset. */
export async function holdPreset(
  host: ToolboxHost,
  event: MusicEvent,
  hold: boolean,
): Promise<void> {
  const preset = event.preset(host.runtime.cpu);
  if (preset) await host.call(hold ? "_CFRetain" : "_CFRelease", preset);
}

export interface NoteData {
  readonly channel: number;
  readonly note: number;
  readonly velocity: number;
  readonly release: number;
  readonly duration: number;
}
export function noteData(bytes: Uint8Array): NoteData {
  return {
    channel: bytes[0] ?? 0,
    note: bytes[1] ?? 0,
    velocity: bytes[Note.Velocity] ?? 0,
    release: bytes[Note.Release] ?? 0,
    duration: bytesView(bytes).getFloat32(Note.Duration, true),
  };
}
export function noteEvent(time: number, note: NoteData): MusicEvent {
  const bytes = Uint8Array.of(note.channel, note.note, note.velocity, note.release, 0, 0, 0, 0);
  bytesView(bytes).setFloat32(Note.Duration, note.duration, true);
  return new MusicEvent(time, EventType.Note, bytes);
}
export function tempoEvent(time: number, tempo: number): MusicEvent {
  return new MusicEvent(time, EventType.Tempo, new Uint8Array(Float64Array.of(tempo).buffer));
}
export const channelEvent = (time: number, message: readonly number[]): MusicEvent => {
  const bytes = new Uint8Array(Bytes.Channel);
  bytes.set(message);
  return new MusicEvent(time, EventType.Channel, bytes);
};
export function rawEvent(time: number, data: Uint8Array): MusicEvent {
  const bytes = new Uint8Array(Bytes.Counted + data.length);
  bytesView(bytes).setUint32(0, data.length, true);
  bytes.set(data, Bytes.Counted);
  return new MusicEvent(time, EventType.Raw, bytes);
}
export const rawData = (bytes: Uint8Array): Uint8Array => bytes.subarray(Bytes.Counted);

export interface MetaData {
  readonly kind: number;
  readonly data: Uint8Array;
}
export function metaEvent(time: number, { kind, data }: MetaData): MusicEvent {
  const bytes = new Uint8Array(Bytes.Meta + data.length);
  bytes[0] = kind;
  bytesView(bytes).setUint32(META_COUNT_AT, data.length, true);
  bytes.set(data, Bytes.Meta);
  return new MusicEvent(time, EventType.Meta, bytes);
}
export const metaData = (bytes: Uint8Array): MetaData => ({
  kind: bytes[0] ?? 0,
  data: bytes.subarray(Bytes.Meta),
});
