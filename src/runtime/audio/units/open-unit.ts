import type { AudioRuntime } from "./audio-state";
import { release } from "./audio-state";
import { RIOC } from "./audio-stream";
import type { AudioComponent } from "./components";
import { newMixer } from "./mixer/mixer-state";
import { uninitializeMixer } from "./mixer/mixer-imports";
import { newOutputUnit } from "./output-unit";

/** Creates an instance of `component` and returns its AudioUnit handle. */
export function openUnit(runtime: AudioRuntime, component: AudioComponent): number {
  const id = runtime.nextHandle++;
  if (component.subtype === RIOC) runtime.units.set(id, newOutputUnit());
  else runtime.mixers.set(id, newMixer(id, component.subtype));
  return id;
}

export function uninitializeUnit(runtime: AudioRuntime, id: number): void {
  const output = runtime.units.get(id),
    mixer = runtime.mixers.get(id);
  if (output) release(runtime, output);
  if (mixer) uninitializeMixer(runtime, mixer);
}

export function disposeUnit(runtime: AudioRuntime, id: number): void {
  uninitializeUnit(runtime, id);
  runtime.units.delete(id);
  runtime.mixers.delete(id);
}
