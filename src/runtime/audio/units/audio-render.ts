import { read32 } from "../../memory/guest-memory";
import type { AudioWork } from "../audio-threads";
import { StreamResampler } from "../stream-output";
import { WorkletStream } from "../worklet-stream";
import { withRenderNotifies } from "./audio-unit-extras";
import { cutShort, freeUnused } from "./audio-state";
import type { AudioRuntime, OutputUnit } from "./audio-state";
import { pullUnit } from "./mixer/mixer-input";
import type { InputSource } from "./mixer/mixer-state";
import { readBufferList, SILENCE_FLAG } from "./render-block";
import type { RenderBlock } from "./render-block";

const RENDER_SLACK = 0.005;
const MAX_BURSTS = 12;
/** The part of the lead that is left when the thread has to render, if nothing else woke it before. */
const LATEST = 0.5;
const MILLISECONDS_PER_SECOND = 1000;

function ownedChannels(channels: Float32Array[]): Float32Array<ArrayBuffer>[] {
  const owned = (channel: Float32Array): channel is Float32Array<ArrayBuffer> =>
    channel.buffer instanceof ArrayBuffer;
  return channels.every(owned) ? channels : channels.map((channel) => channel.slice());
}

function schedule(
  unit: OutputUnit,
  context: AudioContext,
  resampled: Float32Array<ArrayBuffer>[],
): void {
  const { channels } = unit.format,
    count = resampled[0]?.length ?? 0,
    outputRate = context.sampleRate;
  if (unit.stream?.channels !== channels) {
    unit.stream?.close();
    unit.stream = WorkletStream.open(context, channels) ?? null;
  }
  if (unit.stream) {
    // Buffers still scheduled by the fallback path play first; silence keeps the stream behind them.
    const pending = Math.max(0, unit.frame - Math.ceil(context.currentTime * outputRate));
    if (pending)
      unit.stream.push(Array.from({ length: channels }, () => new Float32Array(pending)));
    unit.frame = 0;
    unit.stream.push(resampled);
    return;
  }
  const buffer = context.createBuffer(channels, count, outputRate);
  resampled.forEach((data, channel) => buffer.copyToChannel(data, channel));
  const earliest = Math.ceil((context.currentTime + RENDER_SLACK) * outputRate);
  if (unit.frame < earliest) {
    if (unit.frame) {
      unit.underruns++;
      unit.lead.underrun();
    }
    unit.frame = earliest;
  }
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  unit.sources.add(source);
  source.onended = () => {
    source.disconnect();
    unit.sources.delete(source);
  };
  source.start(unit.frame / outputRate);
  unit.frame += count;
  unit.time = unit.frame / outputRate;
}

/** Runs the guest render callback of `unit`; an error is kept for the app and heard as silence. */
async function renderCallback(
  runtime: AudioRuntime,
  unit: OutputUnit,
  block: RenderBlock,
  source: Extract<InputSource, { proc: number }>,
): Promise<void> {
  const { cpu } = runtime,
    { frames, format, planar } = unit;
  block.prepare(cpu, frames, unit.samples);
  const args = [block.stamp, 0, frames, block.list];
  let failed = false;
  await withRenderNotifies(runtime, unit, block.flags, args, async () => {
    if (cutShort(runtime)) return;
    const call = [source.ref, block.flags, ...args],
      status = Number(await runtime.callGuest(source.proc, call)) | 0;
    if (status) unit.lastError = status;
    failed = status !== 0;
  });
  if (
    failed ||
    read32(cpu, block.flags) & SILENCE_FLAG ||
    !readBufferList(cpu, block.list, format, frames, planar)
  )
    for (const data of planar) data.fill(0);
}

/** Renders the unit connected to `unit`; an error is kept for the app and heard as silence. */
async function renderConnection(
  runtime: AudioRuntime,
  unit: OutputUnit,
  block: RenderBlock,
  source: Extract<InputSource, { unit: number }>,
): Promise<void> {
  const { cpu } = runtime,
    { frames, format, planar } = unit;
  const pull = async () => {
    const status = await pullUnit(runtime, source, frames, planar);
    if (!status) return;
    unit.lastError = status;
    for (const data of planar) data.fill(0);
  };
  if (!unit.notifies.length) {
    await pull();
    return;
  }
  block.prepare(cpu, frames, unit.samples);
  const args = [block.stamp, 0, frames, block.list];
  await withRenderNotifies(runtime, unit, block.flags, args, async () => {
    await pull();
    block.store(cpu, block.list, planar, 0, frames);
  });
  readBufferList(cpu, block.list, format, frames, planar);
}

function recordPeak(unit: OutputUnit): void {
  let { peak } = unit;
  for (const data of unit.planar)
    for (const sample of data) {
      const level = Math.abs(sample);
      if (level > peak) peak = level;
    }
  unit.peak = peak;
}

async function render(
  runtime: AudioRuntime,
  unit: OutputUnit,
  context: AudioContext,
): Promise<void> {
  const { frames, planar, block, source } = unit,
    { rate, channels } = unit.format;
  if (!block) return;
  const began = unit.load ? performance.now() : 0;
  if (!source) for (const data of planar) data.fill(0);
  else if ("unit" in source) await renderConnection(runtime, unit, block, source);
  else await renderCallback(runtime, unit, block, source);
  unit.load?.record(performance.now() - began, frames / rate);
  // The unit, or the sound of the whole app, can stop while its callbacks run.
  if (unit.cut || !runtime.session.active) return;
  recordPeak(unit);
  unit.samples += frames;
  // One continuous resampler and a sample-exact schedule keep buffer joins click-free.
  const outputRate = context.sampleRate;
  if (
    !unit.resampler ||
    unit.resampler.engine.outputRate !== outputRate ||
    unit.resampler.channels !== channels ||
    unit.resampler.rate !== rate
  )
    unit.resampler = { engine: new StreamResampler(rate, outputRate, channels), channels, rate };
  const resampled = ownedChannels(unit.resampler.engine.process(planar));
  if (resampled[0]?.length) schedule(unit, context, resampled);
}

/** Seconds of sound the unit still has to play. */
const queuedSeconds = (unit: OutputUnit, { currentTime }: AudioContext): number =>
  unit.stream ? unit.stream.queuedSeconds : unit.time - currentTime;
const behind = (unit: OutputUnit, context: AudioContext): boolean =>
  unit.started && queuedSeconds(unit, context) < unit.lead.target;

/** Renders ahead of what plays, with the callbacks on the thread that does this. */
export function renderWork(runtime: AudioRuntime, unit: OutputUnit): AudioWork {
  const playing = (): AudioContext | undefined => {
    const { context, session } = runtime;
    return context?.state === "running" && session.active ? context : undefined;
  };
  return {
    ready() {
      const context = playing();
      return !!context && !runtime.rendering.has(unit) && behind(unit, context);
    },
    until() {
      const context = playing();
      if (!context || !unit.started) return Infinity;
      const spare = queuedSeconds(unit, context) - unit.lead.target * LATEST;
      return performance.now() + spare * MILLISECONDS_PER_SECOND;
    },
    async run() {
      const context = playing();
      if (context) await renderAhead(runtime, unit, context);
    },
  };
}
async function renderAhead(
  runtime: AudioRuntime,
  unit: OutputUnit,
  context: AudioContext,
): Promise<void> {
  unit.cut = false;
  runtime.rendering.set(unit, runtime.threads.current());
  try {
    const now = context.currentTime;
    unit.lead.settle(unit.settled ? now - unit.settled : 0);
    unit.settled = now;
    const dry = unit.stream?.takeUnderruns() ?? 0;
    if (dry && unit.started) {
      unit.underruns++;
      unit.lead.underrun();
    }
    const playing = () => runtime.session.active && behind(unit, context);
    // Cap callback count if guest rendering takes longer than real time.
    for (let burst = 0; burst < MAX_BURSTS && !unit.cut && playing(); burst++)
      await render(runtime, unit, context);
  } finally {
    runtime.rendering.delete(unit);
    freeUnused(runtime);
  }
}
