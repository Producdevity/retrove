import {Session} from 'node:inspector';
import {afterEach, expect, test, vi} from 'vite-plus/test';
import {openIPA} from '../../src/runtime/ios/package/ipa.ts';
import {runGuest} from '../../src/runtime/ios/runtime/runtime.ts';
import {fakeGraphics} from './call-graphics.mjs';
import {KINDS} from './call-kinds.mjs';
import {callProgram} from './call-program.mjs';
import {ipa, macho} from './package.mjs';

/**
 * Bytes of JavaScript heap each kind of host call may allocate, garbage included. Every limit is at
 * least twice what was measured, so only a clear growth fails. `RETROVE_BENCH=calls` prints the
 * measured numbers; a change that lowers one should lower its limit.
 */
const LIMITS = {
  'plain call': 60, 'time': 400, 'atomic': 60, 'malloc and free': 500, 'calloc and free': 500, 'strlen': 120, 'strcasecmp': 400,
  'memmove 256': 60, 'snprintf': 15_000, 'mutex trylock and unlock': 150, 'cond signal': 250, 'dispatch_sync_f': 4500,
  'retain and release': 350, 'autorelease pool': 1000, 'message to host class': 450, 'message with argument': 450,
  'message to guest class': 450, 'message to nil': 300, 'qsort 2': 13_000, 'glEnable': 300, 'glUniform4f': 300, 'glUniform4fv': 300,
  'glUniformMatrix4fv': 300, 'glVertexAttribPointer': 300, 'glDrawElements': 600, 'glBufferSubData 256': 500, 'run loop turn': 40_000,
};
const SAMPLING_BYTES = 1024, ATTEMPTS = 3;

afterEach(() => vi.unstubAllGlobals());

/** Bytes allocated between the two `flushed` calls around each kind of the program's loops. */
async function measure(program) {
  const session = new Session(), bytes = {};
  const post = (method, params) => {
    let answer;
    session.post(method, params, (error, result) => { if (error) throw error; answer = result; });
    return answer;
  };
  const total = node => node.children.reduce((sum, child) => sum + total(child), node.selfSize);
  let flushes = 0;
  const gl = fakeGraphics(() => {
    const kind = program.kinds[flushes >> 1];
    if (flushes++ % 2) bytes[kind] = Math.round(total(post('HeapProfiler.stopSampling').profile.head) / program.counts[kind]);
    else post('HeapProfiler.startSampling', {samplingInterval: SAMPLING_BYTES, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true});
  });
  session.connect();
  try {
    const result = await runGuest(await openIPA(ipa(macho(program))), {graphics: () => gl, signal: AbortSignal.timeout(60_000)});
    expect(result.exitStatus).toBe(0);
  } finally {
    session.disconnect();
  }
  return bytes;
}

test('every kind of call has a limit', () => expect(Object.keys(LIMITS)).toEqual(Object.keys(KINDS)));

test('host calls stay within their allocation limits', async () => {
  vi.stubGlobal('localStorage', {getItem: () => null, setItem() {}, removeItem() {}});
  const lowest = {};
  let kinds = Object.keys(LIMITS);
  // Timers and compilation only ever add to a loop they fall into, so a kind over its limit is measured again.
  for (let attempt = 0; attempt < ATTEMPTS && kinds.length; attempt++) {
    const bytes = await measure(callProgram({kinds, warm: 4000, calls: 4000}));
    for (const kind of kinds) lowest[kind] = Math.min(bytes[kind], lowest[kind] ?? Infinity);
    kinds = kinds.filter(kind => lowest[kind] > LIMITS[kind]);
  }
  if (process.env.RETROVE_BENCH) console.log(Object.entries(lowest).map(([kind, n]) => `${kind}\t${n}`).join('\n'));
  expect(kinds.map(kind => `${kind}: ${lowest[kind]} bytes, limit ${LIMITS[kind]}`)).toEqual([]);
}, 90_000);
