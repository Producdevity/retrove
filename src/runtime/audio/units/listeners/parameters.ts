import type { GuestMemory } from "../../../memory/guest-memory";
import { bytesView } from "../../files/audio-file-format";
import { read32 } from "../../../memory/guest-memory";
import type { ToolboxHost } from "../../toolbox/host";
import ranges from "./parameter-ranges.json";
import { MULTICHANNEL_MIXER, SPATIAL_MIXER } from "../components";

const WORDS = 4;
const WORD_BYTES = 4;
const Word = { Unit: 0, Id: 1, Scope: 2, Element: 3 } as const;

/** An AudioUnitParameter or an AudioUnitProperty: both are a unit, an id, a scope and an element. */
export interface Target {
  readonly unit: number;
  readonly id: number;
  readonly scope: number;
  readonly element: number;
}
export function readTarget(cpu: GuestMemory, at: number): Target {
  const word = (index: number) => read32(cpu, at + index * WORD_BYTES);
  return {
    unit: word(Word.Unit),
    id: word(Word.Id),
    scope: word(Word.Scope),
    element: word(Word.Element),
  };
}
export const targetWords = ({ unit, id, scope, element }: Target): number[] => [
  unit,
  id,
  scope,
  element,
];
export const TARGET_BYTES = WORDS * WORD_BYTES;

export interface Range {
  readonly minimum: number;
  readonly maximum: number;
}
/** The parameter ranges in AudioUnitParameters.h. */
const RANGES = new Map([
  [MULTICHANNEL_MIXER, ranges.multichannel],
  [SPATIAL_MIXER, ranges.spatial],
]);

/** What values the parameter takes, or undefined when the unit has no such parameter. */
export function parameterRange(host: ToolboxHost, { unit, id }: Target): Range | undefined {
  const mixer = host.runtime.mixers.get(unit);
  return mixer && RANGES.get(mixer.kind)?.find(({ first, last }) => id >= first && id <= last);
}
/** The parameter's value now, or undefined when the unit has no such parameter. */
export async function parameterValue(
  host: ToolboxHost,
  target: Target,
): Promise<number | undefined> {
  const { cpu, heap } = host.runtime,
    at = heap.alloc(WORD_BYTES);
  if (!at) return undefined;
  try {
    const status = await host.call("_AudioUnitGetParameter", ...targetWords(target), at);
    return status ? undefined : bytesView(cpu.read(at, WORD_BYTES)).getFloat32(0, true);
  } finally {
    heap.free(at);
  }
}
