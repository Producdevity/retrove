import type { GuestMemory } from "../../memory/guest-memory";
import { write32 } from "../../memory/guest-memory";
import { AudioMetrics } from "../../diagnostics/audio-metrics";
import type { AudioThreads } from "../audio-threads";
import type { AudioContextSource, GuestCall, GuestHeap } from "../guest-host";
import { audioSession } from "./audio-session";
import { newSession } from "./session-control";
import type { SessionObjects } from "./session-model";
import {
  afterCallbacks,
  AudioStatus,
  freeUnused,
  inCallback,
  release,
  stopSources,
  withUnit,
} from "./audio-state";
import type { AudioImport, AudioResult, AudioRuntime, OutputUnit } from "./audio-state";
import { unitProperty } from "./audio-unit-properties";
import { unitExtras } from "./audio-unit-extras";
import { componentFor, componentQueries } from "./components";
import { graphImports } from "./graph/graph-imports";
import { uninitializeMixer, withMixers } from "./mixer/mixer-imports";
import { openUnit } from "./open-unit";
import { changeRunning, initializeOutput, startOutput } from "./output-unit";

const Render = { Flags: 1, Stamp: 2, Bus: 3, Frames: 4, List: 5 } as const;

async function renderUnit(runtime: AudioRuntime, args: (index: number) => number): Promise<number> {
  const unit = runtime.units.get(args(0)),
    flags = args(Render.Flags),
    stamp = args(Render.Stamp),
    list = args(Render.List);
  if (!unit || !flags || !stamp || !list) return AudioStatus.Parameter;
  if (!unit.work) return AudioStatus.Uninitialized;
  const { source } = unit;
  if (args(Render.Bus) !== 0 || !source || !("proc" in source)) return AudioStatus.NoCallback;
  if (args(Render.Frames) > unit.maximum) return AudioStatus.BadFrames;
  if (runtime.rendering.has(unit) || inCallback(runtime)) return AudioStatus.Rendering;
  runtime.rendering.set(unit, runtime.threads.current());
  try {
    return Number(
      await runtime.callGuest(source.proc, [
        source.ref,
        flags,
        stamp,
        args(Render.Bus),
        args(Render.Frames),
        list,
      ]),
    );
  } finally {
    runtime.rendering.delete(unit);
    freeUnused(runtime);
  }
}

function setRunning(
  runtime: AudioRuntime,
  args: (index: number) => number,
  change: (unit: OutputUnit) => number,
): AudioResult | Promise<AudioResult> {
  if (inCallback(runtime)) return AudioStatus.Rendering;
  const unit = runtime.units.get(args(0));
  return unit ? changeRunning(runtime, args(0), unit, () => change(unit)) : AudioStatus.Parameter;
}

function unitImports(runtime: AudioRuntime): Record<string, AudioImport> {
  const { cpu, units } = runtime;
  return withMixers(runtime, {
    ...unitExtras(runtime),
    ...componentQueries(runtime),
    _AudioComponentInstanceNew: (args) => {
      if (inCallback(runtime)) return AudioStatus.Rendering;
      const component = componentFor(args(0));
      if (!component || !args(1)) return AudioStatus.Parameter;
      write32(cpu, args(1), openUnit(runtime, component));
      return 0;
    },
    _AudioUnitSetProperty: (args) => unitProperty(runtime, args, true),
    _AudioUnitGetProperty: (args) => unitProperty(runtime, args, false),
    _AudioUnitInitialize: (args) =>
      withUnit(runtime, args, (unit) => initializeOutput(runtime, unit)),
    _AudioUnitRender: (args) => renderUnit(runtime, args),
    _AudioOutputUnitStart: (args) =>
      setRunning(runtime, args, (unit) => startOutput(runtime, unit)),
    _AudioOutputUnitStop: (args) =>
      afterCallbacks(runtime, units.get(args(0)), args(0), () =>
        setRunning(runtime, args, (unit) => {
          stopSources(unit);
          return 0;
        }),
      ),
    _AudioUnitUninitialize: (args) =>
      withUnit(runtime, args, (unit) =>
        afterCallbacks(runtime, unit, args(0), () => {
          release(runtime, unit);
          return 0;
        }),
      ),
    _AudioComponentInstanceDispose: (args) => {
      const codec = runtime.codecs.get(args(0));
      if (codec) {
        codec.decoder?.close();
        runtime.codecs.delete(args(0));
        return 0;
      }
      return withUnit(runtime, args, (unit) =>
        afterCallbacks(runtime, unit, args(0), () => {
          release(runtime, unit);
          units.delete(args(0));
          return 0;
        }),
      );
    },
  });
}

export function audioImports(
  cpu: GuestMemory,
  heap: GuestHeap,
  callGuest: GuestCall,
  getAudioContext: AudioContextSource,
  threads: AudioThreads,
) {
  const runtime: AudioRuntime = {
    cpu,
    heap,
    callGuest,
    getAudioContext,
    units: new Map(),
    mixers: new Map(),
    codecs: new Map(),
    nextHandle: 1,
    unused: [],
    session: newSession(),
    rendering: new Map(),
    mixing: new Set(),
    threads,
    context: undefined,
    objects: undefined,
  };
  const metrics = new AudioMetrics(),
    session = audioSession(runtime);
  const funcs = metrics.track({
    ...unitImports(runtime),
    ...graphImports(runtime),
    ...session.funcs,
  });
  return {
    funcs,
    runtime,
    sessionReady: session.ready,
    pumpSession: (objc: Parameters<typeof session.pump>[0]) => session.pump(objc),
    close(): void {
      session.close();
      for (const unit of runtime.units.values()) release(runtime, unit);
      runtime.units.clear();
      for (const mixer of runtime.mixers.values()) uninitializeMixer(runtime, mixer);
      runtime.mixers.clear();
      for (const codec of runtime.codecs.values()) codec.decoder?.close();
      runtime.codecs.clear();
    },
    session: session.control,
    bindSessionObjects(objects: SessionObjects): void {
      runtime.objects = objects;
    },
    setSessionActive: (enabled: boolean) => session.control.setActive(enabled),
    snapshot: () => ({
      context: runtime.context?.state,
      ready: runtime.session.ready,
      active: runtime.session.active,
      api: metrics.snapshot(),
      units: [...runtime.units.values()].map((unit) => ({
        started: unit.started,
        rate: unit.format.rate,
        channels: unit.format.channels,
        frames: unit.frames,
        samples: unit.samples,
        peak: unit.peak,
        underruns: unit.underruns,
        queuedSources: unit.sources.size,
      })),
    }),
  };
}
