import type { GuestMemory } from "../../memory/guest-memory";
import { read32 } from "../../memory/guest-memory";
import { tag } from "../files/audio-file-format";
import type { GuestArguments } from "../../ios/objc/host";
import { AudioStatus } from "./audio-state";
import type { AudioRuntime } from "./audio-state";
import { MPEG_FORMATS } from "../codecs/mpeg-decoder";
import { IMA4 } from "../queue/audio-queue-format";
import { RIOC } from "./audio-stream";

const WORD_BYTES = 4;
const Field = { Flags: 12, FlagsMask: 16 } as const;
const DESCRIPTION_BYTES = 20;
const OUTPUT_TYPE = tag("auou");
const MIXER_TYPE = tag("aumx");
/** kAudioDecoderComponentType. */
const DECODER_TYPE = tag("adec");
const APPLE = tag("appl");
export const MULTICHANNEL_MIXER = tag("mcmx");
export const SPATIAL_MIXER = tag("3dem");

/** An audio unit or decoder this runtime provides; its subtype doubles as the AudioComponent handle. */
export interface AudioComponent {
  type: number;
  subtype: number;
}
const COMPONENTS: readonly AudioComponent[] = [
  { type: OUTPUT_TYPE, subtype: RIOC },
  { type: MIXER_TYPE, subtype: MULTICHANNEL_MIXER },
  { type: MIXER_TYPE, subtype: SPATIAL_MIXER },
  ...[...MPEG_FORMATS, IMA4].map((subtype) => ({ type: DECODER_TYPE, subtype })),
];

export const isDecoder = ({ type }: AudioComponent): boolean => type === DECODER_TYPE;

/** Whether the AudioComponentDescription at `description` selects `component`; zero fields match any. */
function matches(cpu: GuestMemory, description: number, component: AudioComponent): boolean {
  const wanted = [component.type, component.subtype, APPLE];
  return (
    wanted.every((value, index) => {
      const field = read32(cpu, description + WORD_BYTES * index);
      return !field || field === value;
    }) && !(read32(cpu, description + Field.Flags) & read32(cpu, description + Field.FlagsMask))
  );
}

export function componentAfter(
  cpu: GuestMemory,
  previous: number,
  description: number,
): AudioComponent | undefined {
  const first = COMPONENTS.findIndex((component) => component.subtype === previous) + 1;
  if (!description || (previous && !first)) return undefined;
  return COMPONENTS.slice(first).find((component) => matches(cpu, description, component));
}

export const componentFor = (handle: number): AudioComponent | undefined =>
  COMPONENTS.find((component) => component.subtype === handle);

/** The AudioComponentDescription of `component` as guest bytes. */
export function componentDescription(component: AudioComponent): Uint8Array {
  const bytes = new Uint8Array(DESCRIPTION_BYTES),
    view = new DataView(bytes.buffer);
  for (const [index, value] of [component.type, component.subtype, APPLE].entries())
    view.setUint32(index * WORD_BYTES, value, true);
  return bytes;
}

export function componentQueries(runtime: AudioRuntime) {
  const { cpu } = runtime;
  return {
    _AudioComponentFindNext: (args: GuestArguments) =>
      componentAfter(cpu, args(0), args(1))?.subtype ?? 0,
    _AudioComponentCount: (args: GuestArguments) =>
      args(0) ? COMPONENTS.filter((component) => matches(cpu, args(0), component)).length : 0,
    _AudioComponentGetDescription: (args: GuestArguments) => {
      const component = componentFor(args(0));
      if (!component || !args(1)) return AudioStatus.Parameter;
      cpu.write(args(1), componentDescription(component));
      return 0;
    },
    _AudioComponentInstanceGetComponent: (args: GuestArguments) =>
      runtime.units.has(args(0))
        ? RIOC
        : (runtime.mixers.get(args(0))?.kind ?? runtime.codecs.get(args(0))?.format ?? 0),
  };
}
