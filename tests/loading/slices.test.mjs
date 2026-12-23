import {afterEach, expect, test, vi} from 'vite-plus/test';
import {openIPA} from '../../src/runtime/ios/package/ipa.ts';
import {runGuest} from '../../src/runtime/ios/runtime/runtime.ts';
import {Cond} from './arm.mjs';
import {guestProgram} from './guest-program.mjs';
import {ipa, macho} from './package.mjs';

/**
 * Loops that spend their time in imports must still let the page's timers run. One pass makes
 * several calls, so a slice bounded by its loop heads alone lasts for the whole loop, over a second.
 * The longest gap left is the app's start, a small part of the run on any machine.
 */
const LARGEST_SHARE = 0.5, ATTEMPTS = 3;
const SELECTORS = {string: 'stringWithUTF8String:', hash: 'hash'};
const VARIABLES = {NSString: {text: 'NSString'}, text: {text: 'a string of the usual length'}, format: {text: '%s %d'}, copy: {bytes: 64}};
const LOOPS = {
  'Objective-C messages': {passes: 12_000, repeats: 8, pool: true, pass: ({a, call, address, selector}) => {
    a.mov(0, 7); selector(1, 'string'); address(2, 'text'); call('_objc_msgSend');
    selector(1, 'hash'); call('_objc_msgSend');
  }},
  'C imports': {passes: 20_000, repeats: 16, pass: ({a, call, address}) => {
    address(0, 'copy'); a.movImm(1, 64); address(2, 'format'); address(3, 'text'); call('_snprintf');
  }},
};
const loop = ({passes, repeats, pool = false, pass}) => guestProgram({selectors: SELECTORS, variables: VARIABLES}, out => {
  const {a, call, address} = out;
  address(0, 'NSString'); call('_objc_getClass'); a.mov(7, 0).li(8, passes).label('loop');
  if (pool) { call('_objc_autoreleasePoolPush'); a.mov(9, 0); }
  for (let index = 0; index < repeats; index++) pass(out);
  if (pool) { a.mov(0, 9); call('_objc_autoreleasePoolPop'); }
  a.subsImm(8, 8, 1).b('loop', Cond.NE).movImm(0, 0);
});

/** Runs the program; returns how long it took and the longest time in which no timer ran. */
async function measure(program) {
  const archive = await openIPA(ipa(macho(program)));
  const started = performance.now();
  let last = started, longest = 0;
  const tick = () => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; };
  const timer = setInterval(tick, 1);
  try {
    const result = await runGuest(archive, {signal: AbortSignal.timeout(60_000)});
    tick();
    expect(result.exitStatus).toBe(0);
  } finally {
    clearInterval(timer);
  }
  return {longest: Math.round(longest), took: Math.round(performance.now() - started)};
}

afterEach(() => vi.unstubAllGlobals());

test.each(Object.entries(LOOPS))('timers run during a loop of %s', async (name, options) => {
  vi.stubGlobal('localStorage', {getItem: () => null, setItem() {}, removeItem() {}});
  const program = loop(options);
  let smallest = 1;
  for (let attempt = 0; attempt < ATTEMPTS && smallest > LARGEST_SHARE; attempt++) {
    const {longest, took} = await measure(program);
    if (process.env.RETROVE_BENCH) console.log(`${name}: longest gap ${longest} ms of ${took} ms`);
    smallest = Math.min(smallest, longest / took);
  }
  expect(smallest).toBeLessThan(LARGEST_SHARE);
}, 120_000);
