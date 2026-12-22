import type { GuestMemory } from "../../../memory/guest-memory";
import { read32, write32 } from "../../../memory/guest-memory";
import { i64 } from "../../../ios/libc/float-words";
import type { GuestArguments } from "../../../ios/objc/host";
import type { GuestCall, GuestHeap } from "../../guest-host";
import { u64 } from "../audio-file-format";
import { translate, translationBytes } from "../packet-translation";
import { AudioFileStatus, audioStatus } from "../types";
import type { AudioFileImport } from "../types";
import { Packetizer } from "./packetizer";
import type { Packet } from "./packetizer";
import { streamInfo, StreamStatus } from "./stream-header";
import type { StreamInfo } from "./stream-header";
import { ANNOUNCED, isStreamProperty, READY, streamProperty } from "./stream-properties";

const Open = { Client: 0, Listener: 1, Packets: 2, Hint: 3, Out: 4 } as const;
const Parse = { Bytes: 1, Data: 2, Flags: 3 } as const;
const Seek = { Packet: 1, Out: 3, Flags: 4 } as const;
const Property = { Id: 1, Size: 2, Data: 3 } as const;
const Description = { Bytes: 16, Frames: 8, Size: 12 } as const;
/** kAudioFileStreamPropertyFlag_PropertyIsCached: every value stays available. */
const IS_CACHED = 1;
/** kAudioFileStreamParseFlag_Discontinuity and kAudioFileStreamSeekFlag_OffsetIsEstimated. */
const DISCONTINUITY = 1;
const ESTIMATED = 1;
const WORD_BYTES = 4;

interface Stream {
  readonly id: number;
  readonly client: number;
  readonly listener: number;
  readonly packets: number;
  readonly hint: number;
  /** Bytes that earlier calls gave and no packet or header has used up. */
  carry: Uint8Array;
  info: StreamInfo | null;
  packetizer: Packetizer | null;
  /** Whether a seek already said which packet the next data starts with. */
  positioned: boolean;
  error: number;
  closed: boolean;
}
interface Host {
  readonly cpu: GuestMemory;
  readonly heap: GuestHeap;
  readonly guest: GuestCall;
  readonly streams: Map<number, Stream>;
}

function joined(first: Uint8Array, second: Uint8Array): Uint8Array {
  if (!first.length) return second;
  const bytes = new Uint8Array(first.length + second.length);
  bytes.set(first);
  bytes.set(second, first.length);
  return bytes;
}

/** Tells the property listener about every value the header gave; the last one is "ready". */
async function announce({ cpu, heap, guest }: Host, stream: Stream): Promise<void> {
  const { info, packetizer } = stream,
    flags = heap.alloc(WORD_BYTES);
  if (!info || !packetizer || !flags) return;
  try {
    for (const id of ANNOUNCED) {
      if (stream.closed || !streamProperty(info, packetizer, id)) continue;
      write32(cpu, flags, IS_CACHED);
      await guest(stream.listener, [stream.client, stream.id, id, flags]);
    }
  } finally {
    heap.free(flags);
  }
}

function descriptions(packets: readonly Packet[], first: number): Uint8Array {
  const bytes = new Uint8Array(packets.length * Description.Bytes),
    view = new DataView(bytes.buffer);
  for (const [index, packet] of packets.entries()) {
    const at = index * Description.Bytes;
    view.setBigInt64(at, BigInt(packet.at - first), true);
    view.setUint32(at + Description.Frames, packet.frames, true);
    view.setUint32(at + Description.Size, packet.bytes, true);
  }
  return bytes;
}

/** Hands packets over in one callback, in the guest's own buffer when all of them lie in it. */
async function deliver(
  { cpu, heap, guest }: Host,
  stream: Stream,
  bytes: Uint8Array,
  packets: readonly Packet[],
  data: number,
): Promise<void> {
  const first = packets[0],
    last = packets.at(-1);
  if (!first || !last || stream.closed) return;
  const constant = !!stream.info?.format.packetBytes && !stream.info.layout?.offsets,
    size = last.at + last.bytes - first.at,
    inPlace = first.at >= stream.carry.length;
  const described = constant ? 0 : heap.alloc(packets.length * Description.Bytes),
    copy = inPlace ? 0 : heap.alloc(size);
  try {
    if (described) cpu.write(described, descriptions(packets, first.at));
    if (copy) cpu.write(copy, bytes.subarray(first.at, first.at + size));
    const pointer = inPlace ? data + first.at - stream.carry.length : copy;
    await guest(stream.packets, [stream.client, size, packets.length, pointer, described]);
  } finally {
    if (described) heap.free(described);
    if (copy) heap.free(copy);
  }
}

async function parse(host: Host, stream: Stream, data: number, length: number): Promise<void> {
  let bytes = joined(stream.carry, host.cpu.read(data, length));
  if (!stream.info) {
    const info = await streamInfo(bytes, stream.hint);
    if (!info || info.dataAt > bytes.length) {
      stream.carry = bytes;
      return;
    }
    stream.info = info;
    stream.packetizer = new Packetizer(info);
    await announce(host, stream);
    bytes = bytes.subarray(info.dataAt);
    stream.carry = stream.carry.subarray(Math.min(info.dataAt, stream.carry.length));
    data += Math.max(0, length - bytes.length);
  }
  if (!stream.packetizer) return;
  const { packets, used } = stream.packetizer.split(bytes),
    old = packets.filter((packet) => packet.at < stream.carry.length);
  await deliver(host, stream, bytes, old, data);
  await deliver(host, stream, bytes, packets.slice(old.length), data);
  stream.carry = bytes.slice(used);
}

async function parseBytes(host: Host, stream: Stream, args: GuestArguments): Promise<number> {
  const length = args(Parse.Bytes);
  if (stream.error) return stream.error;
  if (length && !args(Parse.Data)) return AudioFileStatus.Parameter;
  try {
    if (args(Parse.Flags) & DISCONTINUITY && stream.packetizer) {
      stream.carry = new Uint8Array();
      if (!stream.positioned) stream.packetizer.skipGap();
    }
    stream.positioned = false;
    if (length) await parse(host, stream, args(Parse.Data), length);
    return 0;
  } catch (error) {
    const status = audioStatus(error);
    if (status === undefined) throw error;
    // Without a header the rest of the stream means nothing.
    if (!stream.info) stream.error = status;
    return status;
  }
}

function seek({ cpu }: Host, stream: Stream, args: GuestArguments): number {
  const packet = Number(i64(args, Seek.Packet)),
    out = args(Seek.Out),
    { info, packetizer } = stream;
  if (!out) return AudioFileStatus.Parameter;
  if (!info || !packetizer) return StreamStatus.DataUnavailable;
  if (packet < 0 || packet > (info.packetCount ?? Infinity))
    return StreamStatus.InvalidPacketOffset;
  if (!packetizer.exact && packet && !packetizer.averageBytes) return StreamStatus.DataUnavailable;
  packetizer.seek(packet);
  stream.carry = new Uint8Array();
  stream.positioned = true;
  cpu.write(out, u64(BigInt(packetizer.packetOffset(packet))));
  if (args(Seek.Flags)) write32(cpu, args(Seek.Flags), packetizer.exact ? 0 : ESTIMATED);
  return 0;
}

function getProperty({ cpu }: Host, stream: Stream, args: GuestArguments, info: boolean): number {
  const id = args(Property.Id),
    size = args(Property.Size),
    out = args(Property.Data);
  if (!isStreamProperty(id)) return StreamStatus.UnsupportedProperty;
  const fixed = translationBytes(id);
  let value: Uint8Array | undefined;
  if (stream.info && stream.packetizer)
    value = fixed ? new Uint8Array(fixed) : streamProperty(stream.info, stream.packetizer, id);
  else if (id === READY) value = new Uint8Array(WORD_BYTES);
  else return StreamStatus.DataUnavailable;
  if (!value) return StreamStatus.ValueUnknown;
  if (info) {
    if (size) write32(cpu, size, value.length);
    if (out) cpu.write(out, Uint8Array.of(0));
    return 0;
  }
  if (!size || !out) return AudioFileStatus.Parameter;
  if (read32(cpu, size) < value.length) return StreamStatus.BadPropertySize;
  if (fixed && stream.info && stream.packetizer) {
    value = cpu.read(out, fixed).slice();
    if (!translate(stream.packetizer, id, value)) return StreamStatus.ValueUnknown;
  }
  cpu.write(out, value);
  write32(cpu, size, value.length);
  return 0;
}

/** The AudioFileStream API: a parser that finds properties and packets in data as it arrives. */
export function audioFileStreams(
  cpu: GuestMemory,
  heap: GuestHeap,
  guest: GuestCall,
): Record<string, AudioFileImport> {
  const host: Host = { cpu, heap, guest, streams: new Map() };
  let next = 1;
  const withStream =
    (action: (stream: Stream, args: GuestArguments) => number | Promise<number>): AudioFileImport =>
    (args) => {
      const stream = host.streams.get(args(0));
      return stream ? action(stream, args) : AudioFileStatus.Parameter;
    };
  return {
    _AudioFileStreamOpen: (args) => {
      const out = args(Open.Out);
      if (!out || !args(Open.Listener) || !args(Open.Packets)) return AudioFileStatus.Parameter;
      const id = next++;
      host.streams.set(id, {
        id,
        client: args(Open.Client),
        listener: args(Open.Listener),
        packets: args(Open.Packets),
        hint: args(Open.Hint),
        carry: new Uint8Array(),
        info: null,
        packetizer: null,
        positioned: false,
        error: 0,
        closed: false,
      });
      write32(cpu, out, id);
      return 0;
    },
    _AudioFileStreamParseBytes: withStream((stream, args) => parseBytes(host, stream, args)),
    _AudioFileStreamSeek: withStream((stream, args) => seek(host, stream, args)),
    _AudioFileStreamGetPropertyInfo: withStream((stream, args) =>
      getProperty(host, stream, args, true),
    ),
    _AudioFileStreamGetProperty: withStream((stream, args) =>
      getProperty(host, stream, args, false),
    ),
    // AudioFileStream.h defines no settable property.
    _AudioFileStreamSetProperty: withStream((_, args) =>
      isStreamProperty(args(Property.Id))
        ? StreamStatus.IllegalOperation
        : StreamStatus.UnsupportedProperty,
    ),
    _AudioFileStreamClose: withStream((stream) => {
      stream.closed = true;
      host.streams.delete(stream.id);
      return 0;
    }),
  };
}
