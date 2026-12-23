import { AudioStatus, inCallback, SessionStatus, stopSources } from "./audio-state";
import type { AudioRuntime, Session } from "./audio-state";
import {
  canonicalCategory,
  CATEGORY_OPTIONS,
  Category,
  CategoryOption,
  HARDWARE_OUTPUT_CHANNELS,
  KNOWN_OPTIONS,
  MODE_NAMES,
  Mode,
  modeFits,
} from "./session-model";
import type { SessionHardware } from "./session-model";

export const DEFAULT_RATE = 44100;
export const DEFAULT_QUANTUM = 1024;
const MIN_RATE = 8000;
const MAX_RATE = 192000;
const MAX_DURATION = 1;

/** What C AudioSession and AVAudioSession share: one session whose state they both change. */
export interface SessionControl {
  readonly state: Session;
  readonly hardware: () => SessionHardware;
  readonly setActive: (enabled: boolean) => number;
  readonly setCategory: (category: number, options?: number) => number;
  readonly setOptions: (options: number) => number;
  readonly setMode: (mode: number) => number;
  readonly setPreferredRate: (rate: number) => number;
  readonly setPreferredDuration: (seconds: number) => number;
}

export function newSession(): Session {
  return {
    ready: false,
    active: true,
    rate: DEFAULT_RATE,
    duration: DEFAULT_QUANTUM / DEFAULT_RATE,
    category: Category.SoloAmbient,
    mode: Mode.Default,
    options: 0,
    resuming: false,
    interruptionCallback: 0,
    ref: 0,
  };
}

export function setSessionActive(runtime: AudioRuntime, enabled: boolean): number {
  if (inCallback(runtime)) return AudioStatus.Rendering;
  runtime.session.active = enabled;
  if (!enabled)
    for (const unit of runtime.units.values()) {
      const started = unit.started;
      stopSources(unit);
      unit.started = started;
      unit.time = 0;
      unit.frame = 0;
    }
  return 0;
}

export function sessionControl(runtime: AudioRuntime): SessionControl {
  const { session } = runtime;
  const setOptions = (options: number): number => {
    if (options & ~KNOWN_OPTIONS) return AudioStatus.Parameter;
    const allowed = CATEGORY_OPTIONS.get(session.category) ?? 0;
    if (options & ~allowed) return SessionStatus.BadCategory;
    session.options = options;
    return 0;
  };
  return {
    state: session,
    hardware() {
      const context = runtime.context ?? runtime.getAudioContext() ?? undefined;
      const latency = context?.outputLatency ?? context?.baseLatency ?? 0;
      return {
        rate: context?.sampleRate ?? DEFAULT_RATE,
        channels: HARDWARE_OUTPUT_CHANNELS,
        latency: Number.isFinite(latency) ? latency : 0,
      };
    },
    setActive: (enabled) => setSessionActive(runtime, enabled),
    setCategory(requested, options = 0) {
      const category = canonicalCategory(requested);
      if (!CATEGORY_OPTIONS.has(category)) return SessionStatus.BadCategory;
      const previous = { category: session.category, options: session.options };
      session.category = category;
      const status = setOptions(options);
      if (status) {
        Object.assign(session, previous);
        return status;
      }
      if (!modeFits(session.mode, category)) session.mode = Mode.Default;
      return 0;
    },
    setOptions,
    setMode(mode) {
      if (!MODE_NAMES.has(mode)) return SessionStatus.BadProperty;
      if (!modeFits(mode, session.category)) return SessionStatus.BadCategory;
      session.mode = mode;
      return 0;
    },
    setPreferredRate(rate) {
      if (!Number.isFinite(rate) || rate < MIN_RATE || rate > MAX_RATE)
        return AudioStatus.Parameter;
      session.rate = rate;
      return 0;
    },
    setPreferredDuration(seconds) {
      if (!Number.isFinite(seconds) || seconds <= 0 || seconds > MAX_DURATION)
        return AudioStatus.Parameter;
      session.duration = seconds;
      return 0;
    },
  };
}

/** Whether a category plays over the other apps' audio; Ambient always does. */
export function mixesWithOthers(session: Session): boolean {
  return (
    session.category === Category.Ambient || !!(session.options & CategoryOption.MixWithOthers)
  );
}
