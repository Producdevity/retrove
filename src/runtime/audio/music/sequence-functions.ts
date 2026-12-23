import type { GuestArguments } from "../../ios/objc/host";
import { f64 } from "../../ios/libc/float-words";
import { bytesView, u32 } from "../files/audio-file-format";
import type { ToolboxFunction, ToolboxFunctions } from "../toolbox/host";
import { EventType } from "./events";
import { doubleBytes, give, on, type MusicObjects } from "./host";
import { Sequence, SequenceType } from "./sequence";
import { MusicStatus } from "./status";
import type { MeterMap } from "./tempo-map";

const Convert = { Value: 1, Output: 3 } as const;
const ToBar = { Beats: 1, Divisor: 3, Output: 4 } as const;
const FromBar = { Position: 1, Output: 2 } as const;
const IndexedTrack = { Index: 1, Output: 2 } as const;
const Callback = { Proc: 1, Client: 2 } as const;
/** CABarBeatTime. */
const Position = { Beat: 4, Subbeat: 6, Divisor: 8, Bytes: 12 } as const;

function barBeatTime(meters: MeterMap, beats: number, divisor: number): Uint8Array {
  const { bar, beat, part } = meters.at(beats),
    bytes = new Uint8Array(Position.Bytes),
    view = bytesView(bytes);
  view.setInt32(0, bar, true);
  view.setUint16(Position.Beat, beat, true);
  view.setUint16(Position.Subbeat, Math.floor(part * divisor + Number.EPSILON * divisor), true);
  view.setUint16(Position.Divisor, divisor, true);
  return bytes;
}

function timeFunctions(objects: MusicObjects): ToolboxFunctions {
  const { host, sequences } = objects,
    { cpu } = host.runtime,
    onSequence = on(sequences);
  return {
    _MusicSequenceGetSecondsForBeats: onSequence((sequence, args) =>
      give(
        host,
        args(Convert.Output),
        doubleBytes(sequence.tempoMap(cpu).seconds(f64(args, Convert.Value))),
      ),
    ),
    _MusicSequenceGetBeatsForSeconds: onSequence((sequence, args) =>
      give(
        host,
        args(Convert.Output),
        doubleBytes(sequence.tempoMap(cpu).beats(f64(args, Convert.Value))),
      ),
    ),
    _MusicSequenceBeatsToBarBeatTime: onSequence((sequence, args) =>
      give(
        host,
        args(ToBar.Output),
        barBeatTime(sequence.meters(cpu), f64(args, ToBar.Beats), args(ToBar.Divisor)),
      ),
    ),
    _MusicSequenceBarBeatTimeToBeats: onSequence((sequence, args) => {
      const position = args(FromBar.Position);
      if (!position) return MusicStatus.Parameter;
      const view = bytesView(cpu.read(position, Position.Bytes)),
        divisor = view.getUint16(Position.Divisor, true);
      const beats = sequence.meters(cpu).beats({
        bar: view.getInt32(0, true),
        beat: view.getUint16(Position.Beat, true),
        part: divisor ? view.getUint16(Position.Subbeat, true) / divisor : 0,
      });
      return give(host, args(FromBar.Output), doubleBytes(beats));
    }),
  };
}

function trackList(objects: MusicObjects): ToolboxFunctions {
  const { host, sequences, tracks } = objects,
    onSequence = on(sequences);
  const ofTrack = (
    run: (sequence: Sequence, index: number, args: GuestArguments) => number | Promise<number>,
  ): ToolboxFunction =>
    onSequence((sequence, args) => {
      const index = sequence.tracks.findIndex(({ id }) => id === args(1));
      return index < 0 ? MusicStatus.TrackNotFound : run(sequence, index, args);
    });
  return {
    _MusicSequenceNewTrack: onSequence((sequence, args) => {
      if (!args(1)) return MusicStatus.Parameter;
      const track = sequence.addTrack();
      tracks.set(track.id, track);
      return give(host, args(1), u32(track.id));
    }),
    _MusicSequenceDisposeTrack: ofTrack(async (sequence, index) => {
      const [track] = sequence.tracks.splice(index, 1);
      if (!track) return MusicStatus.TrackNotFound;
      tracks.delete(track.id);
      for (const [id, iterator] of objects.iterators)
        if (iterator.track === track) objects.iterators.delete(id);
      await track.remove(host, track.events);
      return 0;
    }),
    _MusicSequenceGetTrackCount: onSequence((sequence, args) =>
      give(host, args(1), u32(sequence.tracks.length)),
    ),
    _MusicSequenceGetIndTrack: onSequence((sequence, args) => {
      const track = sequence.tracks[args(IndexedTrack.Index)];
      return track ? give(host, args(IndexedTrack.Output), u32(track.id)) : MusicStatus.TrackIndex;
    }),
    _MusicSequenceGetTrackIndex: ofTrack((_, index, args) =>
      give(host, args(IndexedTrack.Output), u32(index)),
    ),
    _MusicSequenceGetTempoTrack: onSequence((sequence, args) =>
      give(host, args(1), u32(sequence.tempo.id)),
    ),
  };
}

/** Ends a sequence; players that had it have none after that. */
async function dispose(objects: MusicObjects, sequence: Sequence): Promise<number> {
  objects.sequences.delete(sequence.id);
  for (const player of objects.players.values())
    if (player.sequence === sequence) player.setSequence(undefined);
  for (const [id, iterator] of objects.iterators)
    if (iterator.track.sequence === sequence) objects.iterators.delete(id);
  for (const track of sequence.allTracks) {
    objects.tracks.delete(track.id);
    await track.remove(objects.host, track.events);
  }
  return 0;
}

export function sequenceFunctions(objects: MusicObjects): ToolboxFunctions {
  const { host, sequences } = objects,
    { cpu } = host.runtime,
    onSequence = on(sequences);
  return {
    ...timeFunctions(objects),
    ...trackList(objects),
    _NewMusicSequence: (args) => {
      if (!args(0)) return MusicStatus.Parameter;
      const sequence = new Sequence(objects.nextId(), objects.nextId);
      sequences.set(sequence.id, sequence);
      objects.tracks.set(sequence.tempo.id, sequence.tempo);
      return give(host, args(0), u32(sequence.id));
    },
    _DisposeMusicSequence: onSequence((sequence) => dispose(objects, sequence)),
    _MusicSequenceSetAUGraph: onSequence((sequence, args) => {
      sequence.graph = args(1);
      return 0;
    }),
    _MusicSequenceGetAUGraph: onSequence((sequence, args) => {
      const status = give(host, args(1), u32(sequence.graph));
      // The graph that iOS makes by itself has an instrument, and there is none here.
      return status || (sequence.graph ? 0 : MusicStatus.NoGraph);
    }),
    _MusicSequenceSetMIDIEndpoint: onSequence((_, args) => (args(1) ? MusicStatus.NoEndpoint : 0)),
    _MusicSequenceSetSequenceType: onSequence((sequence, args) => {
      const type = args(1),
        known = Object.values(SequenceType).some((entry) => entry === type),
        timed = sequence.tempo.events.some((event) => event.type === EventType.Tempo);
      if (!known || (timed && type !== SequenceType.Beats)) return MusicStatus.InvalidSequenceType;
      sequence.type = type;
      return 0;
    }),
    _MusicSequenceGetSequenceType: onSequence((sequence, args) =>
      give(host, args(1), u32(sequence.type)),
    ),
    _MusicSequenceSetUserCallback: onSequence((sequence, args) => {
      sequence.callback = { proc: args(Callback.Proc), client: args(Callback.Client) };
      return 0;
    }),
    _MusicSequenceReverse: onSequence(async (sequence) => {
      const length = sequence.length(cpu);
      for (const track of sequence.allTracks) {
        const events = track.events.toReversed();
        for (const event of events)
          event.time = Math.max(0, length - event.time - event.duration(cpu));
        track.events = events;
        track.sort();
      }
      return 0;
    }),
  };
}
