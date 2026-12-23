import { doubleWords } from "../toolbox/words";
import { hostNow, nanoseconds, seconds } from "../toolbox/time-stamp";
import type { ToolboxHost } from "../toolbox/host";
import { bytesView } from "../files/audio-file-format";
import { withBytes } from "../toolbox/values";
import { floatWord } from "../../ios/libc/float-words";
import { EventType, noteData, rawData } from "./events";
import type { MusicEvent } from "./events";
import type { Sequence } from "./sequence";
import { MusicStatus } from "./status";
import type { Track } from "./track";

/** MIDI status bytes of notes on the first channel. */
const Midi = { NoteOff: 0x80, NoteOn: 0x90 } as const;
const WORD_BYTES = 4;
const PresetField = { Element: 4, Value: 8 } as const;
/** kAudioUnitProperty_ClassInfo and kAudioUnitScope_Global. */
const CLASS_INFO = 0;
const ParameterField = { Scope: 4, Element: 8, Value: 12 } as const;

interface Ending {
  /** Beats of the player. */
  readonly time: number;
  readonly unit: number;
  readonly message: readonly [number, number, number];
}

/** A MusicPlayer: gives out the events of its sequence as their time comes. */
export class Player {
  sequence: Sequence | undefined;
  rate = 1;
  playing = false;
  #beats = 0;
  /** The host time at which the player was at #seconds. */
  #host = 0;
  #seconds = 0;
  #ended: Ending[] = [];
  #busy = false;
  #silent = false;
  constructor(private readonly host: ToolboxHost) {}

  setSequence(sequence: Sequence | undefined): void {
    this.sequence = sequence;
    this.playing = false;
    this.#beats = 0;
    this.#ended = [];
  }
  get beats(): number {
    return this.playing ? this.beatsAt(hostNow()) : this.#beats;
  }
  setBeats(beats: number): void {
    this.#beats = beats;
    this.#anchor();
  }
  setRate(rate: number): void {
    this.#beats = this.beats;
    this.rate = rate;
    this.#anchor();
  }
  beatsAt(time: number): number {
    return this.#map().beats(this.#seconds + seconds(time - this.#host) * this.rate);
  }
  hostTimeAt(beats: number): number {
    return this.#host + nanoseconds((this.#map().seconds(beats) - this.#seconds) / this.rate);
  }

  async start(): Promise<number> {
    const { sequence } = this;
    if (!sequence) return MusicStatus.NoSequence;
    if (this.playing) return MusicStatus.InvalidPlayerState;
    if (sequence.graph)
      for (const name of ["_AUGraphInitialize", "_AUGraphStart"]) {
        const status = await this.host.call(name, sequence.graph);
        if (status) return status;
      }
    this.playing = true;
    this.#anchor();
    return 0;
  }
  async stop(): Promise<void> {
    this.#beats = this.beats;
    this.playing = false;
    await this.#endNotes(Infinity);
  }
  /** Plays what became due since the last time. */
  async advance(): Promise<void> {
    const { sequence } = this;
    if (!this.playing || !sequence || this.#busy) return;
    this.#busy = true;
    try {
      const from = this.#beats,
        to = this.beats;
      if (to <= from) return;
      this.#beats = to;
      for (const { track, event, time } of this.#due(sequence, from, to)) {
        await this.#endNotes(time);
        await this.#play(track, event, { time, from, to });
        // A callback may have stopped the player or given it another sequence.
        if (!this.playing || this.sequence !== sequence) return;
      }
      await this.#endNotes(to);
    } finally {
      this.#busy = false;
    }
  }

  #map() {
    if (!this.sequence) throw new Error("A player without a sequence has no tempo");
    return this.sequence.tempoMap(this.host.runtime.cpu);
  }
  #anchor(): void {
    if (!this.sequence) return;
    this.#host = hostNow();
    this.#seconds = this.#map().seconds(this.#beats);
  }
  #due({ tracks }: Sequence, from: number, to: number) {
    const solo = tracks.some((track) => track.solo);
    return tracks
      .filter((track) => !track.mute && (!solo || track.solo))
      .flatMap((track) =>
        track
          .occurrences(this.host.runtime.cpu, from, to)
          .map((occurrence) => ({ ...occurrence, track })),
      )
      .sort((left, right) => left.time - right.time);
  }
  async #play(
    track: Track,
    event: MusicEvent,
    { time, from, to }: { time: number; from: number; to: number },
  ): Promise<void> {
    const { host } = this,
      data = event.data(host.runtime.cpu),
      view = bytesView(data);
    if (event.type === EventType.User) {
      const { proc, client } = track.sequence.callback,
        times = [doubleWords(time), doubleWords(from), doubleWords(to)] as const;
      if (proc)
        await host.runtime.callGuest(proc, [
          ...[client, track.sequence.id, track.id, ...times[0], event.address(host)],
          ...times.slice(1).flat(),
        ]);
      return;
    }
    if (event.type === EventType.Meta) return;
    const unit = await this.#unit(track);
    switch (event.type) {
      case EventType.Note: {
        const { channel, note, velocity, release, duration } = noteData(data);
        const plays = await this.#send(unit, [Midi.NoteOn | channel, note, velocity]);
        if (plays)
          this.#ended.push({
            ...{ time: time + duration, unit },
            message: [Midi.NoteOff | channel, note, release],
          });
        return;
      }
      case EventType.Channel: {
        const [status = 0, first = 0, second = 0] = data;
        await this.#send(unit, [status, first, second]);
        return;
      }
      case EventType.Raw:
        await withBytes(host, rawData(data), (at) =>
          host.call("_MusicDeviceSysEx", unit, at, data.length - WORD_BYTES),
        ).then((status) => this.#report(status));
        return;
      case EventType.Parameter:
        await host.call(
          "_AudioUnitSetParameter",
          ...[unit, view.getUint32(0, true), view.getUint32(ParameterField.Scope, true)],
          view.getUint32(ParameterField.Element, true),
          floatWord(view.getFloat32(ParameterField.Value, true)),
          0,
        );
        return;
      case EventType.Preset:
        await host.call(
          "_AudioUnitSetProperty",
          ...[unit, CLASS_INFO, view.getUint32(0, true)],
          view.getUint32(PresetField.Element, true),
          event.address(host) + PresetField.Value,
          WORD_BYTES,
        );
        return;
      default:
        this.#report(MusicStatus.Parameter);
    }
  }
  /** The audio unit of the graph node that plays `track`, or 0. */
  async #unit(track: Track): Promise<number> {
    const { graph } = track.sequence;
    if (!graph || !track.node) return 0;
    return withBytes(this.host, new Uint8Array(WORD_BYTES), async (at) => {
      const status = await this.host.call("_AUGraphNodeInfo", graph, track.node, 0, at);
      return status ? 0 : bytesView(this.host.runtime.cpu.read(at, WORD_BYTES)).getUint32(0, true);
    });
  }
  /** Sends a MIDI message to an instrument; false when `unit` is none. */
  async #send(unit: number, message: readonly [number, number, number]): Promise<boolean> {
    return this.#report(await this.host.call("_MusicDeviceMIDIEvent", unit, ...message, 0));
  }
  #report(status: number): boolean {
    if (status && !this.#silent) {
      this.#silent = true;
      this.host.warn("A music sequence plays without sound: there is no software instrument");
    }
    return !status;
  }
  async #endNotes(time: number): Promise<void> {
    const over = this.#ended
      .filter((note) => note.time <= time)
      .sort((left, right) => left.time - right.time);
    this.#ended = this.#ended.filter((note) => note.time > time);
    for (const { unit, message } of over) await this.#send(unit, message);
  }
}
