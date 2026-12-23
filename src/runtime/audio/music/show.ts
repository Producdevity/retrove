import type { GuestMemory } from "../../memory/guest-memory";
import { bytesView } from "../files/audio-file-format";
import type { ToolboxFunctions } from "../toolbox/host";
import { withBytes } from "../toolbox/values";
import { EventType, metaData, noteData } from "./events";
import type { MusicEvent } from "./events";
import type { MusicObjects } from "./host";
import type { Sequence } from "./sequence";
import { tempoOf } from "./tempo-map";
import type { Track } from "./track";

const HEX = 16;
const DECIMALS = 3;
const DESCRIPTION_BYTES = 20;
const WORD_BYTES = 4;
const DESCRIPTION_WORDS = 3;
const hex = (value: number): string => `0x${value.toString(HEX)}`;
const names = new Map<number, string>(
  Object.entries(EventType).map(([name, type]) => [type, name]),
);

function describeEvent(cpu: GuestMemory, event: MusicEvent): string {
  const data = event.data(cpu),
    name = names.get(event.type) ?? "Unknown";
  const details = (): string => {
    if (event.type === EventType.Tempo) return `${tempoOf(cpu, event)} bpm`;
    if (event.type === EventType.Meta) return `type ${hex(metaData(data).kind)}`;
    if (event.type !== EventType.Note)
      return [...data].map((byte) => byte.toString(HEX).padStart(1 + 1, "0")).join(" ");
    const { channel, note, velocity, duration } = noteData(data);
    return `channel ${channel}, note ${note}, velocity ${velocity}, duration ${duration}`;
  };
  return `    ${event.time.toFixed(DECIMALS)}: ${name}, ${details()}`;
}
const describeTrack = (cpu: GuestMemory, track: Track, title: string): string[] => [
  `  ${title} ${hex(track.id)}: length ${track.length(cpu)}, ${track.events.length} events`,
  ...track.events.map((event) => describeEvent(cpu, event)),
];
const describeSequence = (cpu: GuestMemory, sequence: Sequence): string[] => [
  `Sequence ${hex(sequence.id)}: ${sequence.tracks.length} tracks, resolution ${sequence.resolution}`,
  ...describeTrack(cpu, sequence.tempo, "Tempo track"),
  ...sequence.tracks.flatMap((track, index) => describeTrack(cpu, track, `Track ${index}`)),
];

/** The nodes of an AUGraph, or undefined when `graph` is none. */
async function describeGraph({ host }: MusicObjects, graph: number): Promise<string[] | undefined> {
  const { cpu } = host.runtime;
  return withBytes(host, new Uint8Array(DESCRIPTION_BYTES + WORD_BYTES), async (at) => {
    const word = () => bytesView(cpu.read(at, WORD_BYTES)).getUint32(0, true);
    if (await host.call("_AUGraphGetNodeCount", graph, at)) return undefined;
    const count = word(),
      lines = [`AudioUnitGraph ${hex(graph)}: ${count} nodes`];
    for (let index = 0; index < count; index++) {
      await host.call("_AUGraphGetIndNode", graph, index, at);
      const node = word();
      await host.call("_AUGraphNodeInfo", graph, node, at, at + DESCRIPTION_BYTES);
      const codes = cpu.read(at, DESCRIPTION_WORDS * WORD_BYTES),
        text = Array.from({ length: DESCRIPTION_WORDS }, (_, field) =>
          String.fromCharCode(
            ...codes.slice(field * WORD_BYTES, (field + 1) * WORD_BYTES).toReversed(),
          ),
        );
      lines.push(`  node ${node}: ${text.map((code) => `'${code}'`).join(" ")}`);
    }
    return lines;
  });
}

/** CAShow and CAShowFile, which print what is in a music object or audio graph. */
export function showFunctions(objects: MusicObjects): ToolboxFunctions {
  const { host, sequences, tracks } = objects,
    { cpu } = host.runtime;
  const describe = async (object: number): Promise<string[] | undefined> => {
    const sequence = sequences.get(object),
      track = tracks.get(object);
    if (sequence) return describeSequence(cpu, sequence);
    if (track) return describeTrack(cpu, track, "Track");
    return describeGraph(objects, object);
  };
  const print = async (object: number, file: number): Promise<number> => {
    if (!object) return 0;
    const lines = await describe(object);
    if (!lines) return host.call("_CFShow", object);
    const text = `${lines.join("\n")}${file ? "\n" : ""}\0`;
    await withBytes(host, new TextEncoder().encode(text), (at) =>
      file ? host.call("_fputs", at, file) : host.call("_puts", at),
    );
    return 0;
  };
  return {
    _CAShow: (args) => print(args(0), 0),
    _CAShowFile: (args) => print(args(0), args(1)),
  };
}
