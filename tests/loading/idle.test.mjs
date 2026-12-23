import {Session} from 'node:inspector';
import {afterEach, expect, test, vi} from 'vite-plus/test';
import {openIPA} from '../../src/runtime/ios/package/ipa.ts';
import {runGuest} from '../../src/runtime/ios/runtime/runtime.ts';
import {fakeGraphics} from './call-graphics.mjs';
import {idleProgram} from './idle-program.mjs';
import {ipa, macho} from './package.mjs';

/**
 * Bytes of JavaScript heap a turn of the main run loop may allocate with nothing to do, at least twice
 * what was measured: `nested` turns the game asks for, and UIKit's own, one for each display refresh.
 */
const LIMITS = {nested: 17_000, refresh: 12_000};
const WARM = 1000, TURNS = 1000, SAMPLING_BYTES = 1024, ATTEMPTS = 3;

afterEach(() => vi.unstubAllGlobals());

async function measure() {
  const session = new Session(), bytes = {}, stop = new AbortController();
  const post = (method, params) => {
    let answer;
    session.post(method, params, (error, result) => { if (error) throw error; answer = result; });
    return answer;
  };
  const total = node => node.children.reduce((sum, child) => sum + total(child), node.selfSize);
  const start = () => post('HeapProfiler.startSampling', {samplingInterval: SAMPLING_BYTES, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true});
  const end = kind => { bytes[kind] = Math.round(total(post('HeapProfiler.stopSampling').profile.head) / TURNS); };
  let flushes = 0, refreshes = 0;
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('requestAnimationFrame', callback => {
    // The renderer has its own requests for frames, so the event loop's are told by their function.
    if (callback.name !== 'finish') return 1;
    if (++refreshes === WARM) start();
    if (refreshes === WARM + TURNS) { end('refresh'); stop.abort(); }
    if (stop.signal.aborted) return 1;
    setImmediate(() => callback(performance.now()));
    return 1;
  });
  session.connect();
  try {
    const gl = fakeGraphics(() => { if (flushes++) end('nested'); else start(); });
    const app = await openIPA(ipa(macho(idleProgram({warm: WARM, turns: TURNS}))));
    await runGuest(app, {graphics: () => gl, signal: stop.signal}).catch(error => { if (!stop.signal.aborted) throw error; });
  } finally {
    session.disconnect();
  }
  return bytes;
}

test('turns of the main run loop with nothing to do stay within their allocation limits', async () => {
  vi.stubGlobal('localStorage', {getItem: () => null, setItem() {}, removeItem() {}});
  let lowest = {nested: Infinity, refresh: Infinity};
  const over = () => Object.keys(LIMITS).filter(kind => !(lowest[kind] <= LIMITS[kind]));
  // Timers and compilation only ever add to what they fall into, so a kind over its limit is measured again.
  for (let attempt = 0; attempt < ATTEMPTS && over().length; attempt++) {
    const bytes = await measure();
    lowest = {nested: Math.min(lowest.nested, bytes.nested), refresh: Math.min(lowest.refresh, bytes.refresh)};
  }
  if (process.env.RETROVE_BENCH) console.log(lowest);
  expect(over().map(kind => `${kind}: ${lowest[kind]} bytes, limit ${LIMITS[kind]}`)).toEqual([]);
}, 90_000);
