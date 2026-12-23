import type { AudioRuntime } from "../audio-state";
import { AudioStatus, cutShort, freeWhenIdle } from "../audio-state";
import { read32 } from "../../../memory/guest-memory";
import { readBufferList, RenderBlock, SILENCE_FLAG } from "../render-block";
import type { InputSource, MixerBus, MixerUnit } from "./mixer-state";
import { renderMixer } from "./mixer-render";

/** Room for slices that need a few more input frames than the first one, because of the rate. */
const SPARE_FRAMES = 64;

/** Renders `frames` frames of the unit `source` into `target`, in slices it accepts. */
export async function pullUnit(
  runtime: AudioRuntime,
  source: Extract<InputSource, { unit: number }>,
  frames: number,
  target: readonly Float32Array[],
  offset = 0,
): Promise<number> {
  const mixer = runtime.mixers.get(source.unit);
  if (!mixer) return AudioStatus.NoCallback;
  for (let done = 0; done < frames;) {
    const count = Math.min(frames - done, mixer.maximum),
      status = await renderMixer(runtime, mixer, count);
    if (status) return status;
    for (const [channel, out] of target.entries()) {
      const rendered = mixer.mix[channel];
      for (let frame = 0; frame < count; frame++)
        out[offset + done + frame] = rendered?.[frame] ?? 0;
    }
    done += count;
  }
  return 0;
}

function blockFor(runtime: AudioRuntime, bus: MixerBus, capacity: number): RenderBlock | null {
  if (bus.block?.format === bus.format && bus.block.capacity >= capacity) return bus.block;
  if (bus.block) freeWhenIdle(runtime, bus.block.address);
  const address = runtime.heap.alloc(RenderBlock.bytes(bus.format, capacity));
  bus.block = address ? new RenderBlock(address, bus.format, capacity) : null;
  return bus.block;
}

/** Asks the guest callback of `bus` for `frames` frames, in slices of at most `maximum`. */
async function pullCallback(
  runtime: AudioRuntime,
  bus: MixerBus,
  number: number,
  source: Extract<InputSource, { proc: number }>,
  frames: number,
  maximum: number,
): Promise<number> {
  const { cpu } = runtime,
    { format } = bus;
  for (let done = 0; done < frames;) {
    // The mixer may be gone by now, and would leave a new block behind.
    if (cutShort(runtime)) {
      for (const out of bus.input) out.fill(0, bus.held + done, bus.held + frames);
      return 0;
    }
    const count = Math.min(frames - done, maximum),
      block = blockFor(runtime, bus, maximum);
    if (!block) return AudioStatus.Allocation;
    block.prepare(cpu, count, bus.samples);
    const args = [source.ref, block.flags, block.stamp, number, count, block.list];
    const status = Number(await runtime.callGuest(source.proc, args)) | 0;
    if (status) return status;
    // The callback may have changed or removed the bus format; its samples then mean nothing.
    if (bus.format !== format || bus.block !== block) return 0;
    if (read32(cpu, block.flags) & SILENCE_FLAG)
      for (const out of bus.input) out.fill(0, bus.held + done, bus.held + done + count);
    else readBufferList(cpu, block.list, format, count, bus.input, bus.held + done);
    bus.samples += count;
    done += count;
  }
  return 0;
}

function reserve(bus: MixerBus, frames: number): void {
  if (bus.input.length === bus.format.channels && (bus.input[0]?.length ?? 0) >= frames) return;
  bus.input = Array.from({ length: bus.format.channels }, (_, channel) => {
    const samples = new Float32Array(frames + SPARE_FRAMES),
      before = bus.input[channel];
    if (before) samples.set(before.subarray(0, bus.held));
    return samples;
  });
}

/**
 * Makes `bus.input` hold the samples that `frames` output frames need when each one advances the
 * input by `step` frames. Positions start at `bus.phase` and interpolate between neighbours.
 */
export async function fillBus(
  runtime: AudioRuntime,
  mixer: MixerUnit,
  bus: MixerBus,
  number: number,
  frames: number,
  step: number,
): Promise<number> {
  const { source } = bus;
  if (!source) return AudioStatus.NoCallback;
  const last = Math.ceil(bus.phase + (frames - 1) * step),
    wanted = Math.max(0, last + 1 - bus.held);
  reserve(bus, bus.held + wanted);
  const status =
    "unit" in source
      ? await pullUnit(runtime, source, wanted, bus.input, bus.held)
      : await pullCallback(runtime, bus, number, source, wanted, mixer.maximum);
  if (!status) bus.held += wanted;
  return status;
}

/** Drops the input frames that `frames` output frames used, keeping what the next slice needs. */
export function consumeBus(bus: MixerBus, frames: number, step: number): void {
  const position = bus.phase + frames * step,
    dropped = Math.min(Math.floor(position), bus.held);
  if (dropped < bus.held) for (const data of bus.input) data.copyWithin(0, dropped, bus.held);
  bus.held -= dropped;
  bus.phase = position - dropped;
}
