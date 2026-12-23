import { read32, write32 } from "../../../memory/guest-memory";
import type { GuestMemory } from "../../../memory/guest-memory";
import type { GuestArguments } from "../../../ios/objc/host";
import { BufferList } from "../../files/client-format";
import { describedPackets } from "../../packet-descriptions";
import type { ToolboxFunction, ToolboxFunctions } from "../../toolbox/host";
import { AudioStatus } from "../../units/audio-state";
import { CodecStatus, completedInput } from "./properties";
import type { CodecState } from "./properties";
import type { CodecStream } from "./stream";

const Append = { Data: 1, Bytes: 2, Packets: 3, Descriptions: 4 } as const;
const AppendList = { List: 1, Packets: 2, Descriptions: 3, Consumed: 4 } as const;
const Produce = { Data: 1, Bytes: 2, Packets: 3, Status: 5 } as const;
const ProduceList = { List: 1, Packets: 2, Status: 4 } as const;

export type RunStream = (stream: CodecStream, args: GuestArguments, state: CodecState) => number;
type OnStream = (run: RunStream) => ToolboxFunction;

/** Appends as many of `count` packets as there is room for, and returns how many and their bytes. */
function append(
  cpu: GuestMemory,
  { stream, inputBytes, input, ...state }: CodecState,
  data: Uint8Array,
  count: number,
  descriptions: number,
): { packets: number; bytes: number } | undefined {
  const size = completedInput({ ...state, stream, inputBytes, input }, input).packetBytes;
  if (!stream || (count && !descriptions && !size)) return undefined;
  if (!count) stream.end();
  const packets = descriptions
    ? describedPackets(cpu, descriptions, count, data)
    : Array.from({ length: Math.min(count, Math.floor(data.length / size)) }, (_, index) =>
        data.subarray(index * size, (index + 1) * size),
      );
  let bytes = 0,
    taken = 0;
  for (const packet of packets) {
    if (stream.inputBytes + packet.length > inputBytes) break;
    stream.append(packet);
    bytes = packet.byteOffset - data.byteOffset + packet.length;
    taken++;
  }
  return { packets: taken, bytes };
}

const appending = (cpu: GuestMemory, onStream: OnStream): ToolboxFunctions => ({
  _AudioCodecAppendInputData: onStream((_, args, state) => {
    const [bytes, packets] = [args(Append.Bytes), args(Append.Packets)];
    if (!bytes || !packets) return AudioStatus.Parameter;
    const count = read32(cpu, packets),
      data = cpu.read(args(Append.Data), read32(cpu, bytes)),
      taken = append(cpu, state, data, count, args(Append.Descriptions));
    if (!taken) return AudioStatus.Parameter;
    write32(cpu, bytes, taken.bytes);
    write32(cpu, packets, taken.packets);
    return count && !taken.packets ? CodecStatus.BufferSpace : 0;
  }),
  _AudioCodecAppendInputBufferList: onStream((_, args, state) => {
    const [list, packets] = [args(AppendList.List), args(AppendList.Packets)];
    if (!list || !packets) return AudioStatus.Parameter;
    const count = read32(cpu, packets),
      entry = list + BufferList.First,
      data = cpu.read(
        read32(cpu, entry + BufferList.Data),
        read32(cpu, entry + BufferList.ByteSize),
      ),
      taken = append(cpu, state, data, count, args(AppendList.Descriptions));
    if (!taken) return AudioStatus.Parameter;
    write32(cpu, packets, taken.packets);
    if (args(AppendList.Consumed)) write32(cpu, args(AppendList.Consumed), taken.bytes);
    return count && !taken.packets ? CodecStatus.BufferSpace : 0;
  }),
});
const producing = (cpu: GuestMemory, onStream: OnStream): ToolboxFunctions => ({
  _AudioCodecProduceOutputPackets: onStream((stream, args) => {
    const [data, bytes, packets] = [args(Produce.Data), args(Produce.Bytes), args(Produce.Packets)],
      { frameBytes, buffers } = stream.output;
    if (!data || !bytes || !packets || buffers !== 1) return AudioStatus.Parameter;
    const room = Math.floor(read32(cpu, bytes) / frameBytes);
    if (!room) return CodecStatus.BufferSpace;
    const made = stream.produce(Math.min(room, read32(cpu, packets)));
    for (const buffer of made.buffers) cpu.write(data, buffer);
    write32(cpu, bytes, made.frames * frameBytes);
    write32(cpu, packets, made.frames);
    if (args(Produce.Status)) write32(cpu, args(Produce.Status), made.status);
    return 0;
  }),
  _AudioCodecProduceOutputBufferList: onStream((stream, args) => {
    const [list, packets] = [args(ProduceList.List), args(ProduceList.Packets)],
      { frameBytes, buffers } = stream.output;
    if (!list || !packets || read32(cpu, list) < buffers) return AudioStatus.Parameter;
    const entries = Array.from(
        { length: buffers },
        (_, index) => list + BufferList.First + index * BufferList.Stride,
      ),
      rooms = entries.map((entry) => read32(cpu, entry + BufferList.ByteSize) / frameBytes),
      room = Math.floor(Math.min(...rooms));
    if (!room) return CodecStatus.BufferSpace;
    const made = stream.produce(Math.min(room, read32(cpu, packets)));
    for (const [index, entry] of entries.entries()) {
      cpu.write(read32(cpu, entry + BufferList.Data), made.buffers[index] ?? new Uint8Array());
      write32(cpu, entry + BufferList.ByteSize, made.frames * frameBytes);
    }
    write32(cpu, packets, made.frames);
    if (args(ProduceList.Status)) write32(cpu, args(ProduceList.Status), made.status);
    return 0;
  }),
});

/** The functions that move packets and samples through an initialized codec. */
export const transferFunctions = (cpu: GuestMemory, onStream: OnStream): ToolboxFunctions => ({
  ...appending(cpu, onStream),
  ...producing(cpu, onStream),
});
