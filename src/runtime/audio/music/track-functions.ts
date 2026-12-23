import { read32, write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../../ios/objc/host";
import { f64 } from "../../ios/libc/float-words";
import { bytesView, u32 } from "../files/audio-file-format";
import type { ToolboxFunction, ToolboxFunctions } from "../toolbox/host";
import { eventBytes, EventType, holdPreset, MusicEvent, tempoEvent } from "./events";
import { doubleBytes, give, on, type MusicObjects } from "./host";
import { MusicStatus } from "./status";
import type { Track } from "./track";

const NewEvent = { Time: 1, Data: 3 } as const;
const Range = { Start: 1, End: 3, Target: 5, Time: 6 } as const;
const PropertyArgument = { Id: 1, Data: 2, Size: 3 } as const;
/** kSequenceTrackProperty_*. */
const Property = {
  Loop: 0,
  Offset: 1,
  Mute: 2,
  Solo: 3,
  Automated: 4,
  Length: 5,
  Resolution: 6,
} as const;
const DOUBLE_BYTES = 8;
const SHORT_BYTES = 2;
const EVENTS: readonly (readonly [string, number])[] = [
  ["_MusicTrackNewMIDINoteEvent", EventType.Note],
  ["_MusicTrackNewMIDIChannelEvent", EventType.Channel],
  ["_MusicTrackNewMIDIRawDataEvent", EventType.Raw],
  ["_MusicTrackNewExtendedNoteEvent", EventType.ExtendedNote],
  ["_MusicTrackNewParameterEvent", EventType.Parameter],
  ["_MusicTrackNewMetaEvent", EventType.Meta],
  ["_MusicTrackNewUserEvent", EventType.User],
  ["_MusicTrackNewAUPresetEvent", EventType.Preset],
];

interface TrackProperty {
  readonly read: () => Uint8Array;
  readonly write?: (view: DataView) => void;
}
/** The property `id`, or undefined when the track has none. */
function trackProperty(objects: MusicObjects, track: Track, id: number): TrackProperty | undefined {
  const { cpu } = objects.host.runtime,
    { sequence } = track;
  switch (id) {
    case Property.Loop:
      return {
        read: () => Uint8Array.of(...doubleBytes(track.loop.beats), ...u32(track.loop.count)),
        write: (view) => {
          track.loop = {
            beats: view.getFloat64(0, true),
            count: view.getInt32(DOUBLE_BYTES, true),
          };
        },
      };
    case Property.Offset:
      return {
        read: () => doubleBytes(track.offset),
        write: (view) => void (track.offset = view.getFloat64(0, true)),
      };
    case Property.Mute:
      return {
        read: () => Uint8Array.of(Number(track.mute)),
        write: (view) => void (track.mute = !!view.getUint8(0)),
      };
    case Property.Solo:
      return {
        read: () => Uint8Array.of(Number(track.solo)),
        write: (view) => void (track.solo = !!view.getUint8(0)),
      };
    case Property.Automated:
      return {
        read: () => u32(track.automated),
        write: (view) => void (track.automated = view.getUint32(0, true)),
      };
    case Property.Length:
      return {
        read: () => doubleBytes(track.length(cpu)),
        write: (view) => void (track.fixedLength = view.getFloat64(0, true)),
      };
    case Property.Resolution:
      if (!track.isTempo) return undefined;
      return {
        read: () => u32(sequence.resolution).subarray(0, SHORT_BYTES),
      };
    default:
      return undefined;
  }
}

function propertyFunctions(objects: MusicObjects): ToolboxFunctions {
  const { cpu } = objects.host.runtime;
  const withProperty = (
    run: (property: TrackProperty, data: number, size: number) => number,
  ): ToolboxFunction =>
    on(objects.tracks)((track, args) => {
      const property = trackProperty(objects, track, args(PropertyArgument.Id)),
        [data, size] = [args(PropertyArgument.Data), args(PropertyArgument.Size)];
      return property ? run(property, data, size) : MusicStatus.Parameter;
    });
  return {
    _MusicTrackSetProperty: withProperty(({ read, write }, data, size) => {
      if (!data || !write || size < read().length) return MusicStatus.Parameter;
      write(bytesView(cpu.read(data, size)));
      return 0;
    }),
    _MusicTrackGetProperty: withProperty(({ read }, data, sizeAt) => {
      const value = read();
      if (!sizeAt) return MusicStatus.Parameter;
      const room = read32(cpu, sizeAt);
      write32(cpu, sizeAt, value.length);
      if (!data) return 0;
      if (room < value.length) return MusicStatus.Parameter;
      cpu.write(data, value);
      return 0;
    }),
  };
}

function editing(objects: MusicObjects): ToolboxFunctions {
  const { host, tracks } = objects,
    onTrack = on(tracks);
  const range = (args: GuestArguments) => ({
    start: f64(args, Range.Start),
    end: f64(args, Range.End),
  });
  const copy = (insert: boolean) =>
    onTrack(async (track, args) => {
      const { start, end } = range(args),
        target = tracks.get(args(Range.Target)),
        at = f64(args, Range.Time);
      if (!target || !(end >= start)) return MusicStatus.Parameter;
      if (track.isTempo !== target.isTempo) return MusicStatus.InvalidEventType;
      const events = track.between(start, end),
        copies = at - start;
      // Copying a track into itself takes the events as they were.
      const times = events.map((event) => event.copy(host.runtime.cpu, event.time));
      if (insert) target.shift(at, end - start);
      await target.copyFrom(host, times, copies);
      return 0;
    });
  return {
    _MusicTrackMoveEvents: onTrack((track, args) => {
      const { start, end } = range(args),
        move = f64(args, Range.Target);
      for (const event of track.between(start, end)) event.time += move;
      track.sort();
      return 0;
    }),
    _MusicTrackClear: onTrack(async (track, args) => {
      const { start, end } = range(args);
      await track.remove(host, track.between(start, end));
      return 0;
    }),
    _MusicTrackCut: onTrack(async (track, args) => {
      const { start, end } = range(args);
      if (!(end >= start)) return MusicStatus.Parameter;
      await track.remove(host, track.between(start, end));
      track.shift(end, start - end);
      return 0;
    }),
    _MusicTrackCopyInsert: copy(true),
    _MusicTrackMerge: copy(false),
  };
}

function eventCreation(objects: MusicObjects): ToolboxFunctions {
  const { host, tracks } = objects,
    { cpu } = host.runtime;
  const create = (type: number) =>
    on(tracks)(async (track, args) => {
      const time = f64(args, NewEvent.Time),
        data = args(NewEvent.Data),
        size = data ? eventBytes(cpu, type, data) : undefined;
      if (size === undefined || !Number.isFinite(time)) return MusicStatus.Parameter;
      if (!track.accepts(type)) return MusicStatus.InvalidEventType;
      const event = new MusicEvent(time, type, cpu.read(data, size));
      track.insert(event);
      await holdPreset(host, event, true);
      return 0;
    });
  return {
    ...Object.fromEntries(EVENTS.map(([name, type]) => [name, create(type)])),
    _MusicTrackNewExtendedTempoEvent: on(tracks)((track, args) => {
      const [time, tempo] = [f64(args, NewEvent.Time), f64(args, NewEvent.Data)];
      if (!track.accepts(EventType.Tempo)) return MusicStatus.InvalidEventType;
      if (!Number.isFinite(time) || !(tempo > 0)) return MusicStatus.Parameter;
      track.insert(tempoEvent(time, tempo));
      return 0;
    }),
  };
}

export function trackFunctions(objects: MusicObjects): ToolboxFunctions {
  const { host, tracks } = objects,
    onTrack = on(tracks);
  return {
    ...eventCreation(objects),
    ...editing(objects),
    ...propertyFunctions(objects),
    _MusicTrackGetSequence: onTrack((track, args) => give(host, args(1), u32(track.sequence.id))),
    _MusicTrackSetDestNode: onTrack((track, args) => {
      track.node = args(1);
      return 0;
    }),
    _MusicTrackGetDestNode: onTrack((track, args) => give(host, args(1), u32(track.node))),
    // There are no MIDI endpoints in the browser, so none can be set or found.
    _MusicTrackSetDestMIDIEndpoint: onTrack((_, args) => (args(1) ? MusicStatus.NoEndpoint : 0)),
    _MusicTrackGetDestMIDIEndpoint: onTrack((_, args) =>
      args(1) ? MusicStatus.IllegalDestination : MusicStatus.Parameter,
    ),
  };
}
