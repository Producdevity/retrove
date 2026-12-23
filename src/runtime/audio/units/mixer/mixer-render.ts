import type { AudioRuntime } from "../audio-state";
import { AudioStatus, freeWhenIdle, freeUnused } from "../audio-state";
import { withRenderNotifies } from "../audio-unit-extras";
import { SPATIAL_MIXER } from "../components";
import { read32, write32 } from "../../../memory/guest-memory";
import { readBufferList, RenderBlock, SILENCE_FLAG } from "../render-block";
import type { GuestArguments } from "../../../ios/objc/host";
import { decibels, updateTarget } from "./mixer-gains";
import { consumeBus, fillBus } from "./mixer-input";
import { measure } from "./mixer-meter";
import type { MixerBus, MixerUnit } from "./mixer-state";

const Render = { Flags: 1, Stamp: 2, Bus: 3, Frames: 4, List: 5 } as const;
const MIN_RATE = 0.5;
const MAX_RATE = 2;

function reserveMix(mixer: MixerUnit): void {
  const { channels } = mixer.output.format;
  if (mixer.mix.length === channels && mixer.mix[0]?.length === mixer.maximum) return;
  mixer.mix = Array.from({ length: channels }, () => new Float32Array(mixer.maximum));
}

/** Adds one bus to the mix, moving each gain evenly from the last slice's value to the new one. */
function addBus(mixer: MixerUnit, bus: MixerBus, frames: number, step: number): void {
  const outputs = mixer.mix.length,
    { target } = bus;
  const from = (bus.gains ??= target.slice());
  for (const [channel, input] of bus.input.entries())
    for (const [output, mix] of mixer.mix.entries()) {
      const at = channel * outputs + output,
        start = from[at] ?? 0,
        end = target[at] ?? 0,
        change = (end - start) / frames;
      from[at] = end;
      if (!start && !end) continue;
      for (let frame = 0; frame < frames; frame++) {
        const position = bus.phase + frame * step,
          base = Math.floor(position),
          fraction = position - base,
          before = input[base] ?? 0;
        const sample = fraction
          ? before + ((input[base + 1] ?? before) - before) * fraction
          : before;
        mix[frame] = (mix[frame] ?? 0) + sample * (start + change * (frame + 1));
      }
    }
}

function applyOutputGain(mixer: MixerUnit, frames: number): void {
  const { output } = mixer,
    target = mixer.kind === SPATIAL_MIXER ? decibels(output.volume) : output.volume,
    end = output.enabled ? target : 0,
    start = output.gain ?? end,
    change = (end - start) / frames;
  output.gain = end;
  if (output.metering) measure(output.before, mixer.mix, 0, frames, 1);
  if (start !== 1 || end !== 1)
    for (const mix of mixer.mix)
      for (let frame = 0; frame < frames; frame++)
        mix[frame] = (mix[frame] ?? 0) * (start + change * (frame + 1));
  if (output.metering) measure(output.after, mixer.mix, 0, frames, 1);
}

async function mixBuses(runtime: AudioRuntime, mixer: MixerUnit, frames: number): Promise<number> {
  for (const mix of mixer.mix) mix.fill(0, 0, frames);
  mixer.silent = true;
  for (const [number, bus] of mixer.buses.entries()) {
    if (!bus.source || !bus.enabled) continue;
    const { spatial } = bus,
      rate =
        mixer.kind === SPATIAL_MIXER ? Math.max(MIN_RATE, Math.min(MAX_RATE, spatial.rate)) : 1,
      step = (bus.format.rate * rate) / mixer.output.format.rate;
    const status = await fillBus(runtime, mixer, bus, number, frames, step);
    if (status) return status;
    updateTarget(mixer.kind, bus, mixer.mix.length);
    addBus(mixer, bus, frames, step);
    if (bus.metering) {
      const first = Math.floor(bus.phase),
        used = Math.min(bus.held - first, Math.ceil(frames * step));
      measure(bus.before, bus.input, first, used, 1);
      measure(bus.after, bus.input, first, used, Math.abs(bus.volume));
    }
    consumeBus(bus, frames, step);
    mixer.silent = false;
  }
  applyOutputGain(mixer, frames);
  return 0;
}

/** Guest memory for one slice in the output format, for notifies and for lists without buffers. */
function outputBlock(runtime: AudioRuntime, mixer: MixerUnit): RenderBlock | null {
  const { format } = mixer.output;
  if (mixer.block?.format === format && mixer.block.capacity >= mixer.maximum) return mixer.block;
  if (mixer.block) freeWhenIdle(runtime, mixer.block.address);
  const address = runtime.heap.alloc(RenderBlock.bytes(format, mixer.maximum));
  mixer.block = address ? new RenderBlock(address, format, mixer.maximum) : null;
  return mixer.block;
}

async function renderSlice(
  runtime: AudioRuntime,
  mixer: MixerUnit,
  frames: number,
): Promise<number> {
  if (!mixer.notifies.length) return mixBuses(runtime, mixer, frames);
  const { cpu } = runtime,
    block = outputBlock(runtime, mixer);
  if (!block) return AudioStatus.Allocation;
  block.prepare(cpu, frames, mixer.samples);
  let status = 0;
  await withRenderNotifies(
    runtime,
    mixer,
    block.flags,
    [block.stamp, 0, frames, block.list],
    async () => {
      status = await mixBuses(runtime, mixer, frames);
      if (!status) block.store(cpu, block.list, mixer.mix, 0, frames);
      if (mixer.silent) write32(cpu, block.flags, read32(cpu, block.flags) | SILENCE_FLAG);
    },
  );
  if (!status) readBufferList(cpu, block.list, block.format, frames, mixer.mix);
  return status;
}

/** Mixes the next `frames` frames of `mixer` into `mixer.mix`; returns an OSStatus. */
export async function renderMixer(
  runtime: AudioRuntime,
  mixer: MixerUnit,
  frames: number,
): Promise<number> {
  if (!mixer.initialized) return AudioStatus.Uninitialized;
  if (frames > mixer.maximum) return AudioStatus.BadFrames;
  if (runtime.mixing.has(mixer)) return AudioStatus.Rendering;
  runtime.mixing.add(mixer);
  try {
    reserveMix(mixer);
    const status = await renderSlice(runtime, mixer, frames);
    mixer.samples += frames;
    if (status) mixer.lastError = status;
    return status;
  } finally {
    runtime.mixing.delete(mixer);
    freeUnused(runtime);
  }
}

/** AudioUnitRender on a mixer, called by the guest itself, often from its RemoteIO callback. */
export async function renderToGuest(
  runtime: AudioRuntime,
  mixer: MixerUnit,
  args: GuestArguments,
): Promise<number> {
  const { cpu } = runtime,
    frames = args(Render.Frames),
    list = args(Render.List);
  if (!args(Render.Stamp) || !list) return AudioStatus.Parameter;
  if (args(Render.Bus) !== 0) return AudioStatus.BadElement;
  const status = await renderMixer(runtime, mixer, frames);
  if (status) return status;
  if (!mixer.initialized) return AudioStatus.Uninitialized;
  const block = outputBlock(runtime, mixer);
  if (!block) return AudioStatus.Allocation;
  block.lend(cpu, list, frames);
  if (!block.store(cpu, list, mixer.mix, 0, frames)) return AudioStatus.Parameter;
  if (mixer.silent && args(Render.Flags))
    write32(cpu, args(Render.Flags), read32(cpu, args(Render.Flags)) | SILENCE_FLAG);
  return 0;
}
