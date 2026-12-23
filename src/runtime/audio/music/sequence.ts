import type { GuestMemory } from "../../memory/guest-memory";
import { tag } from "../files/audio-file-format";
import { MeterMap, tempoMap, TempoMap } from "./tempo-map";
import { Track } from "./track";

/** kMusicSequenceType_*. */
export const SequenceType = {
  Beats: tag("beat"),
  Seconds: tag("secs"),
  Samples: tag("samp"),
} as const;
const SAMPLE_RATE = 44100;
/** Pulses in a quarter note, for a file that asks for no other number. */
export const DEFAULT_RESOLUTION = 480;

/** A MusicSequence: a tempo track and the tracks that play by it. */
export class Sequence {
  type: number = SequenceType.Beats;
  readonly tempo: Track;
  tracks: Track[] = [];
  graph = 0;
  resolution = DEFAULT_RESOLUTION;
  /** The guest function that gets user events. */
  callback = { proc: 0, client: 0 };

  constructor(
    readonly id: number,
    private readonly nextId: () => number,
  ) {
    this.tempo = new Track(nextId(), this);
  }
  get allTracks(): Track[] {
    return [this.tempo, ...this.tracks];
  }
  addTrack(): Track {
    const track = new Track(this.nextId(), this);
    this.tracks.push(track);
    return track;
  }
  tempoMap(cpu: GuestMemory): TempoMap {
    if (this.type === SequenceType.Beats) return tempoMap(cpu, this.tempo.events);
    return new TempoMap([], this.type === SequenceType.Seconds ? 1 : SAMPLE_RATE);
  }
  meters(cpu: GuestMemory): MeterMap {
    return new MeterMap(cpu, this.tempo.events);
  }
  length(cpu: GuestMemory): number {
    return this.tracks.reduce(
      (length, track) => Math.max(length, track.offset + track.length(cpu)),
      0,
    );
  }
}
