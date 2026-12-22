import type { GuestMemory } from "../../memory/guest-memory";
import { read32, write32 } from "../../memory/guest-memory";
import type { GuestCall } from "../guest-host";
import { describedPackets } from "../packet-descriptions";
import { listBytes, readBufferList, writeEmptyList } from "./buffer-list";
import type { BufferEntry } from "./buffer-list";
import type { InputSource, PulledInput } from "./converter";
import { ConverterStatus, decodeFrames } from "./format";
import type { PcmLayout } from "./format";
import { PacketInput } from "./packet-input";

/** Guest memory for one call: the packet count, the description pointer and the buffer list. */
const Scratch = { Packets: 0, Descriptions: 4, List: 8 } as const;
export const scratchBytes = (input: PcmLayout | PacketInput): number =>
  Scratch.List + listBytes(input instanceof PacketInput ? 1 : input.buffers);

export interface InputProc {
  readonly converter: number;
  readonly proc: number;
  readonly userData: number;
  readonly scratch: number;
}
interface Delivery {
  readonly status: number;
  readonly packets: number;
  readonly buffers: readonly BufferEntry[];
}

const NOTHING = new Float64Array();
const end = (status: number): PulledInput => ({ status, samples: NOTHING });

export function buffersFrames(entries: readonly BufferEntry[], frameBytes: number): number {
  return Math.min(...entries.map(({ size }) => Math.floor(size / frameBytes)));
}

/** Asks a guest's AudioConverterComplexInputDataProc for a converter's input. */
export function inputPull(
  cpu: GuestMemory,
  guest: GuestCall,
  call: InputProc,
  input: PcmLayout | PacketInput,
): InputSource {
  const packetsAt = call.scratch + Scratch.Packets,
    descriptionsAt = call.scratch + Scratch.Descriptions,
    list = call.scratch + Scratch.List;
  async function ask(
    packets: number,
    buffers: number,
    channels: number,
    described: number,
  ): Promise<Delivery> {
    write32(cpu, packetsAt, packets);
    write32(cpu, descriptionsAt, 0);
    writeEmptyList(cpu, list, buffers, channels);
    const result = await guest(call.proc, [
        call.converter,
        packetsAt,
        list,
        described,
        call.userData,
      ]),
      status = Number(result) | 0,
      entries = status ? undefined : readBufferList(cpu, list, buffers);
    return { status, packets: entries ? read32(cpu, packetsAt) : 0, buffers: entries ?? [] };
  }

  async function pullFrames(layout: PcmLayout, frames: number): Promise<PulledInput> {
    const { status, packets, buffers } = await ask(
      frames,
      layout.buffers,
      layout.bufferChannels,
      0,
    );
    if (!packets) return end(status);
    const count = Math.min(packets, buffersFrames(buffers, layout.frameBytes)),
      bytes = buffers.map(({ data }) => cpu.read(data, count * layout.frameBytes));
    return { status, samples: decodeFrames(layout, bytes, count) };
  }
  let ended = false;
  async function pullPackets(source: PacketInput, frames: number): Promise<PulledInput> {
    if (ended) return end(0);
    for (;;) {
      const { status, packets, buffers } = await ask(
          source.packetsFor(frames),
          1,
          source.channels,
          descriptionsAt,
        ),
        [buffer] = buffers;
      if (!status && !packets) ended = true;
      if (!packets || !buffer) return { status, samples: ended ? source.finish() : NOTHING };
      const descriptions = read32(cpu, descriptionsAt),
        data = cpu.read(buffer.data, buffer.size);
      if (!descriptions && packets > 1) return end(ConverterStatus.RequiresPacketDescriptions);
      const samples = source.decode(
        descriptions ? describedPackets(cpu, descriptions, packets, data) : [data],
      );
      if (samples.length) return { status, samples };
    }
  }
  return (frames) =>
    input instanceof PacketInput ? pullPackets(input, frames) : pullFrames(input, frames);
}
