import {PerformanceObserver} from 'node:perf_hooks';
import {vi} from 'vite-plus/test';
import {openIPA} from '../../src/runtime/ios/package/ipa.ts';
import {runGuest} from '../../src/runtime/ios/runtime/runtime.ts';
import {nodeExecutionPort} from '../../src/runtime/cpu/worker/testing/node-port.ts';
import {configureWorkerThreads} from '../../src/runtime/cpu/worker/worker-host.ts';
import {Gauge, gauges} from '../../src/runtime/diagnostics/gauges.ts';
import {program} from './program.mjs';
import {ipa, macho} from './package.mjs';

/** Builds the generated app once per option set. */
export function app(options) {
  const built = program(options);
  return {built, blob: ipa(macho(built))};
}

/**
 * The longest gap between main-thread event loop turns while `promise` runs and the longest from
 * the one where translated code was first dropped (startup is not in it), how many gaps passed 50
 * and 100 ms, the time spent collecting garbage and its longest single collection, and the live
 * translated code at its peak and on average over time.
 */
async function pauses(promise) {
  let gcMs = 0, longestGcMs = 0;
  const collections = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      gcMs += entry.duration;
      longestGcMs = Math.max(longestGcMs, entry.duration);
    }
  });
  collections.observe({entryTypes: ['gc']});
  let last = performance.now(), longest = 0, running = true, peakCode = 0, over50 = 0, over100 = 0, codeSum = 0, samples = 0;
  let dropped = false, longestDropped = 0, code = 0;
  const tick = () => {
    const now = performance.now(),
      live = gauges.value(Gauge.TranslatedCodeBytes);
    longest = Math.max(longest, now - last);
    dropped ||= live < code;
    if (dropped) longestDropped = Math.max(longestDropped, now - last);
    code = live;
    if (now - last > 50) over50++;
    if (now - last > 100) over100++;
    peakCode = Math.max(peakCode, live);
    codeSum += live * (now - last);
    samples += now - last;
    last = now;
    if (running) setImmediate(tick);
  };
  setImmediate(tick);
  try {
    const value = await promise;
    for (const entry of collections.takeRecords()) {
      gcMs += entry.duration;
      longestGcMs = Math.max(longestGcMs, entry.duration);
    }
    return {value, longestPauseMs: longest, longestDroppedPauseMs: longestDropped, pausesOver50: over50, pausesOver100: over100, peakCodeBytes: peakCode,
      meanCodeBytes: samples ? codeSum / samples : 0, gcMs, longestGcMs};
  } finally {
    running = false;
    collections.disconnect();
  }
}

/**
 * Runs the app with worker threads on (every created thread placed on a worker, `bundle` from
 * `bundleNodeWorker`) or off, and returns timings and the final snapshot's counters.
 */
export async function run(blob, {bundle, timeoutMs = 60_000, settings = {}, wrap = port => port, graphics, audioContext, mediaHost} = {}) {
  const workers = bundle !== undefined;
  const stored = {...settings, ...(workers ? {'retrove.sharedMemory': 'on', 'retrove.workerThreads': 'on'} : {})};
  vi.stubGlobal('localStorage', {getItem: key => stored[key] ?? null, setItem() {}, removeItem() {}});
  if (workers) {
    vi.stubGlobal('crossOriginIsolated', true);
    configureWorkerThreads({place: () => true, spawn: () => wrap(nodeExecutionPort(bundle))});
  }
  let snapshot;
  const limit = new AbortController(),
    timer = setTimeout(() => limit.abort(new DOMException('The run took too long', 'TimeoutError')), timeoutMs);
  try {
    const archive = await openIPA(blob), started = performance.now();
    const {value: result, longestPauseMs, longestDroppedPauseMs, pausesOver50, pausesOver100, peakCodeBytes, meanCodeBytes, gcMs, longestGcMs} = await pauses(runGuest(archive, {...(graphics && {graphics}), ...(audioContext && {audioContext}), ...(mediaHost && {mediaHost}), signal: limit.signal, report: s => { snapshot = s; }}));
    const rssMB = Math.round(process.memoryUsage().rss / (1 << 20));
    return {result, elapsedMs: performance.now() - started, longestPauseMs, longestDroppedPauseMs, pausesOver50, pausesOver100, peakCodeBytes, meanCodeBytes, gcMs, longestGcMs, rssMB, snapshot};
  } finally {
    clearTimeout(timer);
    // An app that another thread ended leaves its event loop waiting for a refresh.
    limit.abort();
    vi.unstubAllGlobals();
    configureWorkerThreads({place: () => false});
  }
}

/** The counters a comparison reports, from a run. */
export function summary({result, elapsedMs, longestPauseMs, longestDroppedPauseMs, pausesOver50, pausesOver100, peakCodeBytes, meanCodeBytes, gcMs, longestGcMs, rssMB, snapshot}) {
  const translation = snapshot?.translation ?? {}, threads = snapshot?.workerThreads;
  return {
    exit: result.exitStatus,
    ms: Math.round(elapsedMs),
    longestPauseMs: Math.round(longestPauseMs),
    afterDropPauseMs: Math.round(longestDroppedPauseMs ?? 0),
    pausesOver50,
    pausesOver100,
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
    flushed: translation.flushedFunctions,
    refetched: translation.refetchedFunctions,
    refetchMs: Math.round(translation.refetchMs ?? 0),
    reclaims: translation.reclaims,
    reclaimed: translation.reclaimedModules,
    rearmed: translation.rearmedModules,
    reclaimMs: Math.round(translation.longestReclaimMs ?? 0),
    peakLiveKB: Math.round((peakCodeBytes ?? 0) / 1024),
    meanLiveKB: Math.round((meanCodeBytes ?? 0) / 1024),
    gcMs: Math.round(gcMs ?? 0),
    longestGcMs: Math.round(longestGcMs ?? 0),
    rssMB,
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
