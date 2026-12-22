import { AudioStatus } from "./audio-state";
import type { AudioRuntime } from "./audio-state";
import { INVALID_CONNECTION } from "./graph/graph-status";
import type { InputSource } from "./mixer/mixer-state";

/** The mixer whose output `source` names, or undefined for callbacks and disposed units. */
export const sourceMixer = (runtime: AudioRuntime, source: InputSource | null) =>
  source && "unit" in source ? runtime.mixers.get(source.unit) : undefined;

/**
 * Sets or clears what feeds input `element` of the unit `id`. A connection gives the input the
 * stream format of the output it is connected to, as kAudioUnitProperty_MakeConnection does.
 */
export function setInputSource(
  runtime: AudioRuntime,
  id: number,
  element: number,
  source: InputSource | null,
): number {
  const origin = sourceMixer(runtime, source);
  if (source && "unit" in source && (!origin || source.bus !== 0)) return INVALID_CONNECTION;
  const output = runtime.units.get(id);
  if (output) {
    if (element !== 0) return AudioStatus.BadElement;
    if (origin && !output.work) {
      output.raw = origin.output.raw;
      output.format = origin.output.format;
    }
    output.source = source;
    return 0;
  }
  const bus = runtime.mixers.get(id)?.buses[element];
  if (!bus) return runtime.mixers.has(id) ? AudioStatus.BadElement : AudioStatus.Parameter;
  if (origin) {
    bus.raw = origin.output.raw;
    bus.format = origin.output.format;
  }
  bus.source = source;
  return 0;
}
