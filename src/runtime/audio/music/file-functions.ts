import { tag } from "../files/audio-file-format";
import { fileStatus } from "../files/imports";
import { audioURLSource } from "../files/source";
import { AudioFileError } from "../files/types";
import { ERASE } from "../files/write/imports";
import { urlStorage } from "../files/write/storage";
import type { ToolboxFunctions } from "../toolbox/host";
import { write32 } from "../../memory/guest-memory";
import { owned } from "../toolbox/values";
import { EventType, metaData } from "./events";
import { on, type MusicObjects } from "./host";
import { Meta } from "./midi/messages";
import { loadMidiFile } from "./midi/load";
import { saveMidiFile } from "./midi/save";
import type { Sequence } from "./sequence";
import { MusicStatus } from "./status";
import { tempoOf } from "./tempo-map";

const Load = { Source: 1, Type: 2, Flags: 3 } as const;
const Create = { URL: 1, Type: 2, Flags: 3, Resolution: 4 } as const;
const CreateData = { Type: 1, Resolution: 3, Output: 4 } as const;
/** kMusicSequenceFile_AnyType and kMusicSequenceFile_MIDIType. */
const FileType = { Any: 0, Midi: tag("midi") } as const;
const UNSUPPORTED_TYPE = tag("typ?");
const SHORT_BITS = 16;
const BINARY = 2;
const DECIMALS = 3;

/** The kAFInfoDictionary_* entries that a sequence has something for. */
function information(objects: MusicObjects, sequence: Sequence): [string, string][] {
  const { cpu } = objects.host.runtime,
    { events } = sequence.tempo,
    all = [...events, ...sequence.tracks.flatMap((track) => track.events)];
  const text = (kind: number): string | undefined => {
    const found = all.find(
      (event) => event.type === EventType.Meta && metaData(event.data(cpu)).kind === kind,
    );
    return found && new TextDecoder().decode(metaData(found.data(cpu)).data);
  };
  const signature = events
      .filter((event) => event.type === EventType.Meta)
      .map((event) => metaData(event.data(cpu)))
      .find(({ kind }) => kind === Meta.TimeSignature)?.data,
    tempo = events.find((event) => event.type === EventType.Tempo),
    length = sequence.tempoMap(cpu).seconds(sequence.length(cpu));
  const entries: [string, string | undefined][] = [
    ["title", text(Meta.Name)],
    ["copyright", text(Meta.Copyright)],
    ["tempo", tempo && String(Number(tempoOf(cpu, tempo).toFixed(DECIMALS)))],
    ["time signature", signature && `${signature[0] ?? 0}/${BINARY ** (signature[1] ?? 0)}`],
    ["approximate duration in seconds", String(Number(length.toFixed(DECIMALS)))],
  ];
  return entries.flatMap(([key, value]) => (value === undefined ? [] : [[key, value]]));
}

async function readAll(objects: MusicObjects, url: number): Promise<Uint8Array> {
  const source = await audioURLSource(objects.host.io, url);
  try {
    return source.size ? await source.read(0, source.size) : new Uint8Array();
  } finally {
    await source.close?.();
  }
}

/** Loading and saving standard MIDI files. */
export function musicFileFunctions(objects: MusicObjects): ToolboxFunctions {
  const { host, sequences } = objects,
    { cpu } = host.runtime,
    onSequence = on(sequences);
  const load = async (
    sequence: Sequence,
    type: number,
    flags: number,
    read: () => Promise<Uint8Array>,
  ): Promise<void> => {
    if (type !== FileType.Any && type !== FileType.Midi) throw new AudioFileError(UNSUPPORTED_TYPE);
    for (const track of loadMidiFile(cpu, sequence, await read(), flags))
      objects.tracks.set(track.id, track);
  };
  const save = (sequence: Sequence, type: number, resolution: number): Uint8Array => {
    if (type !== FileType.Midi) throw new AudioFileError(UNSUPPORTED_TYPE);
    return saveMidiFile(cpu, sequence, (resolution << SHORT_BITS) >> SHORT_BITS);
  };
  return {
    _MusicSequenceFileLoad: onSequence((sequence, args) => {
      const url = args(Load.Source);
      if (!url) return MusicStatus.Parameter;
      return fileStatus(
        load(sequence, args(Load.Type), args(Load.Flags), () => readAll(objects, url)),
      );
    }),
    _MusicSequenceFileLoadData: onSequence((sequence, args) => {
      const data = args(Load.Source);
      if (!data) return MusicStatus.Parameter;
      return fileStatus(
        load(sequence, args(Load.Type), args(Load.Flags), async () => {
          const size = await host.call("_CFDataGetLength", data);
          return cpu.read(await host.call("_CFDataGetBytePtr", data), size).slice();
        }),
      );
    }),
    _MusicSequenceFileCreate: onSequence((sequence, args) => {
      const [url, type, flags, resolution] = [
        args(Create.URL),
        args(Create.Type),
        args(Create.Flags),
        args(Create.Resolution),
      ];
      if (!url) return MusicStatus.Parameter;
      const write = async () => {
        const bytes = save(sequence, type, resolution),
          storage = await urlStorage(host.io, url, !!(flags & ERASE));
        try {
          await storage.write(0, bytes);
        } finally {
          await storage.close();
        }
      };
      return fileStatus(write());
    }),
    _MusicSequenceFileCreateData: onSequence((sequence, args) => {
      const output = args(CreateData.Output),
        [type, resolution] = [args(CreateData.Type), args(CreateData.Resolution)];
      if (!output) return MusicStatus.Parameter;
      const create = async () =>
        write32(cpu, output, await owned.data(host, save(sequence, type, resolution)));
      return fileStatus(create());
    }),
    _MusicSequenceGetInfoDictionary: async (args) => {
      const sequence = sequences.get(args(0)),
        entries: [string, number][] = [];
      if (!sequence) return 0;
      for (const [key, value] of information(objects, sequence))
        entries.push([key, await owned.string(host, value)]);
      return owned.dictionary(host, entries);
    },
  };
}
