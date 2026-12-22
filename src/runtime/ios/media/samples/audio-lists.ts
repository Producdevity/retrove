import { LINEAR_PCM } from "../../../audio/files/audio-file-format";
import { BufferList, listBytes, readBufferList } from "../../../audio/converter/buffer-list";
import type { Argument as Arguments } from "../../libc/float-words";
import type { BlockBuffers } from "../blocks/block-buffers";
import { store } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { audioOf, readableAudio } from "./audio-access";
import { isPlanar, listBuffers } from "./audio-packets";
import type { SampleParts } from "./creation-functions";
import { SampleStatus } from "./sample-buffers";

const ASSURE_ALIGNMENT = 1;
const ALIGNMENT = 16;
const ListWord = {
  Needed: 1,
  List: 2,
  Room: 3,
  MemoryAllocator: 5,
  Flags: 6,
  Block: 7,
} as const;
const SetListWord = { MemoryAllocator: 2, List: 4 } as const;
const CopyWord = { Offset: 1, Frames: 2, List: 3 } as const;

/** A block buffer with one block for each piece, zero without memory. */
async function joined(
  host: MediaHost,
  blocks: BlockBuffers,
  pieces: readonly Uint8Array[],
  allocator: number,
): Promise<number> {
  const whole = blocks.create();
  for (const bytes of pieces) {
    const piece = await blocks.copyOf(bytes, allocator || host.defaultAllocator());
    if (!piece) {
      await host.release(whole);
      return 0;
    }
    blocks.append(whole, { buffer: piece, offset: 0, length: bytes.length });
    await host.release(piece);
  }
  return whole;
}

/** The one address of a range, undefined when it is scattered or not aligned as asked. */
function addressOf(
  blocks: BlockBuffers,
  data: number,
  [offset, length]: readonly [number, number],
  aligned: boolean,
): number | undefined {
  const [span, second] = blocks.spans(data, offset, length);
  if (!span?.block.address || second) return undefined;
  const address = span.block.address + span.offset;
  return aligned && address % ALIGNMENT ? undefined : address;
}

/** Describes the audio in an AudioBufferList whose memory a retained block buffer keeps. */
export async function audioBufferList(
  host: MediaHost,
  parts: SampleParts,
  a: Arguments,
): Promise<number> {
  const { blocks } = parts;
  const audio = readableAudio(parts, a(0));
  if (typeof audio === "number") return audio;
  const { format, buffer } = audio,
    count = listBuffers(format),
    list = a(ListWord.List);
  store(host, a(ListWord.Needed), listBytes(count));
  if (!list) return SampleStatus.Ok;
  if (a(ListWord.Room) < listBytes(count)) return SampleStatus.ArrayTooSmall;
  if (!a(ListWord.Block)) return SampleStatus.RequiredParameterMissing;
  const size = Math.floor(blocks.length(buffer.data) / count),
    aligned = (a(ListWord.Flags) & ASSURE_ALIGNMENT) !== 0,
    indices = Array.from({ length: count }, (_, index) => index);
  const place = (data: number) =>
    indices.map((index) => addressOf(blocks, data, [index * size, size], aligned));
  let addresses = place(buffer.data),
    owner = buffer.data;
  if (addresses.includes(undefined)) {
    const pieces = indices.map((index) => blocks.read(buffer.data, index * size, size));
    const present = pieces.filter((piece) => piece !== undefined);
    if (present.length < count) return SampleStatus.BufferNotReady;
    owner = await joined(host, blocks, present, a(ListWord.MemoryAllocator));
    if (!owner) return SampleStatus.AllocationFailed;
    addresses = place(owner);
    if (addresses.includes(undefined)) {
      await host.release(owner);
      return SampleStatus.AllocationFailed;
    }
  } else host.retain(owner);
  host.write(list + BufferList.Count, count);
  addresses.forEach((address = 0, index) => {
    const entry = list + BufferList.First + index * BufferList.Stride;
    host.write(entry + BufferList.Channels, isPlanar(format) ? 1 : format.channels);
    host.write(entry + BufferList.ByteSize, size);
    host.write(entry + BufferList.Data, address);
  });
  host.write(a(ListWord.Block), owner);
  return SampleStatus.Ok;
}

/** Gives a sample buffer a copy of the bytes in an AudioBufferList. */
export async function setAudioBufferList(
  host: MediaHost,
  parts: SampleParts,
  a: Arguments,
): Promise<number> {
  const { samples, blocks } = parts,
    { cpu } = host;
  const audio = audioOf(parts, a(0));
  if (typeof audio === "number") return audio;
  if (audio.buffer.data) return SampleStatus.AlreadyHasDataBuffer;
  if (!a(SetListWord.List)) return SampleStatus.RequiredParameterMissing;
  const entries = readBufferList(cpu, a(SetListWord.List), listBuffers(audio.format));
  if (!entries) return SampleStatus.InvalidSampleData;
  const pieces = entries.map(({ data, size }) => cpu.read(data, size)),
    block = await joined(host, blocks, pieces, a(SetListWord.MemoryAllocator));
  if (!block) return SampleStatus.AllocationFailed;
  const status = samples.setData(a(0), block);
  await host.release(block);
  return status === SampleStatus.Ok ? samples.markReady(a(0)) : status;
}

/** Copies frames of PCM audio into the buffers of an AudioBufferList. */
export function copyFrames({ cpu }: MediaHost, parts: SampleParts, a: Arguments): number {
  const audio = readableAudio(parts, a(0));
  if (typeof audio === "number") return audio;
  const { format, buffer } = audio,
    [start, frames] = [a(CopyWord.Offset) | 0, a(CopyWord.Frames) | 0];
  if (format.format !== LINEAR_PCM) return SampleStatus.InvalidMediaTypeForOperation;
  if (start < 0 || frames < 0 || start + frames > buffer.count)
    return SampleStatus.SampleIndexOutOfRange;
  const count = listBuffers(format),
    entries = a(CopyWord.List) ? readBufferList(cpu, a(CopyWord.List), count) : undefined;
  if (!entries) return SampleStatus.RequiredParameterMissing;
  const bytes = frames * format.frameBytes;
  if (entries.some(({ size }) => size < bytes)) return SampleStatus.ArrayTooSmall;
  for (const [index, { data }] of entries.entries()) {
    const channel = index * buffer.count * format.frameBytes,
      piece = parts.blocks.read(buffer.data, channel + start * format.frameBytes, bytes);
    if (!piece) return SampleStatus.InvalidSampleData;
    cpu.write(data, piece);
  }
  return SampleStatus.Ok;
}
