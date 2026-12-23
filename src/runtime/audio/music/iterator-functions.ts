import type { ToolboxFunctions } from "../toolbox/host";
import { write32 } from "../../memory/guest-memory";
import { f64 } from "../../ios/libc/float-words";
import { u32 } from "../files/audio-file-format";
import { eventBytes, holdPreset, MusicEvent } from "./events";
import { doubleBytes, give, on, type MusicObjects } from "./host";
import { EventIterator } from "./iterator";
import { MusicStatus } from "./status";

const Info = { Time: 1, Type: 2, Data: 3, Size: 4 } as const;
const Change = { Type: 1, Data: 2 } as const;

export function iteratorFunctions(objects: MusicObjects): ToolboxFunctions {
  const { host, iterators, tracks } = objects,
    { cpu } = host.runtime,
    onIterator = on(iterators);
  const flag = (read: (iterator: EventIterator) => boolean) =>
    onIterator((iterator, args) => give(host, args(1), Uint8Array.of(Number(read(iterator)))));
  return {
    _NewMusicEventIterator: on(tracks)((track, args) => {
      const id = objects.nextId(),
        status = give(host, args(1), u32(id));
      if (!status) iterators.set(id, new EventIterator(track));
      return status;
    }),
    _DisposeMusicEventIterator: (args) => (iterators.delete(args(0)) ? 0 : MusicStatus.Parameter),
    _MusicEventIteratorSeek: onIterator((iterator, args) => {
      iterator.seek(f64(args, 1));
      return 0;
    }),
    _MusicEventIteratorNextEvent: onIterator((iterator) =>
      iterator.next() ? 0 : MusicStatus.EndOfTrack,
    ),
    _MusicEventIteratorPreviousEvent: onIterator((iterator) =>
      iterator.previous() ? 0 : MusicStatus.StartOfTrack,
    ),
    _MusicEventIteratorHasPreviousEvent: flag((iterator) => iterator.hasPrevious),
    _MusicEventIteratorHasNextEvent: flag((iterator) => iterator.hasNext),
    _MusicEventIteratorHasCurrentEvent: flag((iterator) => iterator.current !== undefined),
    _MusicEventIteratorGetEventInfo: onIterator(({ current }, args) => {
      if (!current) return MusicStatus.EndOfTrack;
      if (args(Info.Time)) cpu.write(args(Info.Time), doubleBytes(current.time));
      for (const [output, value] of [
        [args(Info.Type), () => current.type],
        [args(Info.Data), () => current.address(host)],
        [args(Info.Size), () => current.size],
      ] as const)
        if (output) write32(cpu, output, value());
      return 0;
    }),
    _MusicEventIteratorSetEventInfo: onIterator(async (iterator, args) => {
      const { current, track } = iterator,
        [type, data] = [args(Change.Type), args(Change.Data)],
        size = data ? eventBytes(cpu, type, data) : undefined;
      if (!current) return MusicStatus.EndOfTrack;
      if (!data) return MusicStatus.Parameter;
      if (size === undefined || !track.accepts(type)) return MusicStatus.InvalidEventType;
      const event = new MusicEvent(current.time, type, cpu.read(data, size));
      iterator.replace(event);
      await holdPreset(host, event, true);
      await holdPreset(host, current, false);
      current.free(host);
      return 0;
    }),
    _MusicEventIteratorSetEventTime: onIterator(({ current, track }, args) => {
      if (!current) return MusicStatus.EndOfTrack;
      const time = f64(args, 1);
      if (!Number.isFinite(time)) return MusicStatus.Parameter;
      track.events.splice(track.events.indexOf(current), 1);
      current.time = time;
      track.insert(current);
      return 0;
    }),
    _MusicEventIteratorDeleteEvent: onIterator(async ({ current, track }) => {
      if (!current) return MusicStatus.EndOfTrack;
      await track.remove(host, [current]);
      return 0;
    }),
  };
}
