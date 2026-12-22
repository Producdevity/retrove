import { WORD_BYTES } from "../../abi/scalars";
import { Argument } from "../../foundation/core-foundation/types";
import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { store } from "../objects/media-host";
import type { MediaHost } from "../objects/media-host";
import { audioOf } from "./audio-access";
import { audioBufferList, copyFrames, setAudioBufferList } from "./audio-lists";
import { needsPackets, packetDescriptions } from "./audio-packets";
import type { SampleParts } from "./creation-functions";
import { SampleStatus } from "./sample-buffers";

/** The functions between sample buffers and AudioBufferLists or packet descriptions. */
export function audioSampleFunctions(
  host: MediaHost,
  parts: SampleParts,
): Record<string, CoreFoundationFunction> {
  const { samples } = parts,
    { cpu } = host;
  /** The packet descriptions, empty for formats that need none. */
  const packets = (pointer: number): Uint8Array | number => {
    const audio = audioOf(parts, pointer);
    if (typeof audio === "number") return audio;
    if (!needsPackets(audio.format)) return new Uint8Array();
    return packetDescriptions(audio.buffer, audio.format) ?? SampleStatus.BufferHasNoSampleSizes;
  };
  return {
    _CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer: (a) =>
      audioBufferList(host, parts, a),
    _CMSampleBufferSetDataBufferFromAudioBufferList: (a) => setAudioBufferList(host, parts, a),
    _CMSampleBufferCopyPCMDataIntoAudioBufferList: (a) => copyFrames(host, parts, a),
    _CMSampleBufferGetAudioStreamPacketDescriptions: (a) => {
      const found = packets(a(0));
      if (typeof found === "number") return found;
      store(host, a(Argument.Fourth), found.length);
      if (!a(Argument.Third) || !found.length) return SampleStatus.Ok;
      if (a(Argument.Second) < found.length) return SampleStatus.ArrayTooSmall;
      cpu.write(a(Argument.Third), found);
      return SampleStatus.Ok;
    },
    _CMSampleBufferGetAudioStreamPacketDescriptionsPtr: (a) => {
      const found = packets(a(0)),
        buffer = samples.get(a(0));
      if (typeof found === "number" || !buffer)
        return typeof found === "number" ? found : samples.absence(a(0));
      if (found.length && !buffer.packetAddress) {
        buffer.packetAddress = host.heap.alloc(Math.max(found.length, WORD_BYTES));
        cpu.write(buffer.packetAddress, found);
      }
      store(host, a(Argument.Second), buffer.packetAddress);
      store(host, a(Argument.Third), found.length);
      return SampleStatus.Ok;
    },
  };
}
