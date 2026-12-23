import 'fake-indexeddb/auto';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {afterEach, beforeAll, test, vi} from 'vite-plus/test';
import {openIPA} from '../src/runtime/ios/package/ipa.ts';
import {runGuest} from '../src/runtime/ios/runtime/runtime.ts';
import {bundleNodeWorker, nodeExecutionPort} from '../src/runtime/cpu/worker/testing/node-port.ts';
import {configureWorkerThreads} from '../src/runtime/cpu/worker/worker-host.ts';
import {countingWebGL} from './unity-player/webgl.mjs';

// The program in tests/unity-player, compiled for ARMv7 by tests/c-fixture.py: an app that starts
// and draws as Unity's generated Xcode project does. It prints each check that fails.
const RUN_LIMIT = 30_000;
const CHECKS = /\w+\.c:\d+: [^\n]*/g;
const FRAME_MS = 16;
const FRAMES = 15;
let bundle = '';
beforeAll(async () => {
  bundle = await bundleNodeWorker(new URL('../src/runtime/cpu/worker/serve-execution.ts', import.meta.url), 'serveExecution');
}, RUN_LIMIT);
afterEach(() => {
  vi.unstubAllGlobals();
  configureWorkerThreads({place: () => false});
});

async function play(settings) {
  vi.stubGlobal('localStorage', {getItem: key => settings[key] ?? null, setItem() {}, removeItem() {}});
  vi.stubGlobal('requestAnimationFrame', callback => setTimeout(() => callback(performance.now()), FRAME_MS));
  vi.stubGlobal('cancelAnimationFrame', id => clearTimeout(id));
  const file = await readFile(new URL('./fixtures/unity-player.ipa', import.meta.url)), {gl, counts} = countingWebGL(vi);
  let output = '';
  const result = await runGuest(await openIPA(new Blob([file])), {
    graphics: () => gl,
    log: text => { output += text; },
    signal: AbortSignal.timeout(RUN_LIMIT),
  });
  assert.deepEqual(output.match(CHECKS) ?? [], []);
  assert.match(output, /finished/);
  assert.equal(result.exitStatus, 0);
  assert.ok(counts.clears >= FRAMES);
}

for (const cpu of ['own', 'unicorn'])
  test(`a Unity-style player draws from each of its frame loops on the ${cpu} CPU`, async () => {
    await play({'retrove.cpu': cpu});
  }, RUN_LIMIT);

test('a Unity-style player draws with its threads on execution workers', async () => {
  vi.stubGlobal('crossOriginIsolated', true);
  let placed = 0;
  configureWorkerThreads({place: () => (placed++, true), spawn: () => nodeExecutionPort(bundle)});
  await play({'retrove.sharedMemory': 'on', 'retrove.workerThreads': 'on'});
  assert.ok(placed > 0);
}, RUN_LIMIT);
