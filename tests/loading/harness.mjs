import {vi} from 'vite-plus/test';
import {openIPA} from '../../src/runtime/ios/package/ipa.ts';
import {runGuest} from '../../src/runtime/ios/runtime/runtime.ts';
import {nodeExecutionPort} from '../../src/runtime/cpu/worker/testing/node-port.ts';
import {configureWorkerThreads} from '../../src/runtime/cpu/worker/worker-host.ts';
import {program} from './program.mjs';
import {ipa, macho} from './package.mjs';

/** Builds the generated app once per option set. */
export function app(options) {
  const built = program(options);
  return {built, blob: ipa(macho(built))};
}

/** The longest gap between main-thread event loop turns while `promise` runs. */
async function pauses(promise) {
  let last = performance.now(), longest = 0, running = true;
  const tick = () => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
    if (running) setImmediate(tick);
  };
  setImmediate(tick);
  try {
    return {value: await promise, longestPauseMs: longest};
  } finally {
    running = false;
  }
}

/**
 * Runs the app with worker threads on (every created thread placed on a worker, `bundle` from
 * `bundleNodeWorker`) or off, and returns timings and the final snapshot's counters.
 */
export async function run(blob, {bundle, timeoutMs = 60_000, settings = {}, wrap = port => port} = {}) {
  const workers = bundle !== undefined;
  const stored = {...settings, ...(workers ? {'retrove.sharedMemory': 'on', 'retrove.workerThreads': 'on'} : {})};
  vi.stubGlobal('localStorage', {getItem: key => stored[key] ?? null, setItem() {}, removeItem() {}});
  if (workers) {
    vi.stubGlobal('crossOriginIsolated', true);
    configureWorkerThreads({place: () => true, spawn: () => wrap(nodeExecutionPort(bundle))});
  }
  let snapshot;
  try {
    const archive = await openIPA(blob), started = performance.now();
    const {value: result, longestPauseMs} = await pauses(runGuest(archive, {signal: AbortSignal.timeout(timeoutMs), report: s => { snapshot = s; }}));
    return {result, elapsedMs: performance.now() - started, longestPauseMs, snapshot};
  } finally {
    vi.unstubAllGlobals();
    configureWorkerThreads({place: () => false});
  }
}

/** The counters a comparison reports, from a run. */
export function summary({result, elapsedMs, longestPauseMs, snapshot}) {
  const translation = snapshot?.translation ?? {}, threads = snapshot?.workerThreads;
  return {
    exit: result.exitStatus,
    ms: Math.round(elapsedMs),
    longestPauseMs: Math.round(longestPauseMs),
    roundTrips: threads?.hostCalls ?? 0,
    maxRoundTripMs: Math.round(threads?.maxRoundTripMs ?? 0),
    codeRequests: threads?.codeRequests ?? 0,
    codeMs: Math.round(threads?.codeMs ?? 0),
    codeWaitMs: Math.round(threads?.codeWaitMs ?? 0),
    maxCodeWaitMs: Math.round(threads?.maxCodeWaitMs ?? 0),
    localCalls: threads?.localCalls ?? 0,
    translated: translation.translatedFunctions,
    batches: translation.batches,
    wasmKB: Math.round((translation.wasmBytes ?? 0) / 1024),
    translateMs: Math.round(translation.translateMs ?? 0),
    compileMs: Math.round(translation.compileMs ?? 0),
    flushes: translation.flushes,
    deferred: translation.deferredModules,
    workerModules: translation.workerModules,
    workerTranslations: threads?.workerTranslations ?? 0,
    workerTranslationErrors: threads?.workerTranslationErrors ?? 0,
    workerTranslateMs: Math.round(translation.workerTranslateMs ?? 0),
    materialized: translation.materializedModules,
  };
}

/** An execution port whose worker refuses every translation, as a worker whose translator throws would. */
export function refusingTranslations(port) {
  const handlers = [];
  return {
    ...port,
    post: (message, transfer) => {
      if (message?.type !== 'translate') return port.post(message, transfer);
      setTimeout(() => { for (const handler of handlers) handler({type: 'translated', error: 'refused'}); }, 0);
    },
    listen: handler => { handlers.push(handler); port.listen(handler); },
  };
}

/** Sends the worker translation requests it cannot read; the worker must answer with an error. */
export function malformedRequests(port) {
  return {...port, post: (message, transfer) => port.post(message?.type === 'translate' ? {type: 'translate', job: 0} : message, transfer)};
}

/** Strips every translation reply to its type, as a reply that arrives damaged. */
export function malformedReplies(port) {
  return {
    ...port,
    listen: handler => port.listen(message => handler(message?.type === 'translated' ? {type: 'translated'} : message)),
  };
}
