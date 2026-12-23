import {afterEach, expect, test, vi} from 'vite-plus/test';
import {Cond} from './arm.mjs';
import {appProgram, LIBRARIES} from './app-program.mjs';
import {fakeGraphics} from './call-graphics.mjs';
import {run} from './harness.mjs';
import {ipa, macho} from './package.mjs';

/**
 * Apps that wait in a run loop of their own for a sound or a movie to end, from a method that UIKit's loop
 * called. Each leaves a trail of digits, which is its exit status; 8 stands for a wait that never ended.
 */
const SELECTORS = {
  alloc: 'alloc', init: 'init', launched: 'application:didFinishLaunchingWithOptions:', show: 'makeKeyAndVisible',
  string: 'stringWithUTF8String:', bundle: 'mainBundle', path: 'executablePath', file: 'fileURLWithPath:', open: 'initWithContentsOfURL:error:',
  movie: 'initWithContentURL:', delegate: 'setDelegate:', play: 'play', ended: 'audioPlayerDidFinishPlaying:successfully:', noted: 'noted:',
  center: 'defaultCenter', observe: 'addObserver:selector:name:object:', player: 'playerWithURL:',
};
const CLASSES = ['NSObject', 'NSString', 'NSBundle', 'NSURL', 'NSNotificationCenter', 'UIWindow', 'AVAudioPlayer', 'AVPlayer', 'MPMoviePlayerController', 'Private',
  'MPMoviePlayerPlaybackDidFinishNotification', 'AVPlayerItemDidPlayToEndTimeNotification'];
const WORDS = ['cls', 'mode', 'private', 'url', 'made', 'window', 'a', 'b', 'first', 'second', 'done', 'other', 'sound', 'finished', 'never'];
const SOUND_MS = 60, FRAME_MS = 16, TURNS = 40, TURN_SECONDS = 0.01, RUNS = 3, RUN_SECONDS = 1;

afterEach(() => vi.unstubAllGlobals());

/** An audio output on which every sound lasts `SOUND_MS`. */
function output() {
  const began = performance.now(), node = () => ({connect() {}, disconnect() {}, gain: {}, pan: {}, playbackRate: {}});
  const samples = {duration: SOUND_MS / 1000, length: 2646, numberOfChannels: 1, sampleRate: 44_100, getChannelData: () => new Float32Array(2646)};
  return {
    state: 'running', sampleRate: 44_100, destination: {}, decodeAudioData: async () => samples, createGain: node, createStereoPanner: node,
    get currentTime() { return (performance.now() - began) / 1000; },
    createBufferSource: () => { const source = {...node(), start: () => setTimeout(() => source.onended?.(), SOUND_MS), stop() {}}; return source; },
  };
}
/** A video that plays any file for `SOUND_MS`. */
class Video extends EventTarget {
  style = {setProperty() {}}; dataset = {}; buffered = {length: 0}; textTracks = new EventTarget(); error = null; src = '';
  paused = true; ended = false; muted = false; volume = 1; playbackRate = 1; currentTime = 0; duration = SOUND_MS / 1000; videoWidth = 64; videoHeight = 32; readyState = 4;
  load() { if (this.src) queueMicrotask(() => { for (const name of ['loadedmetadata', 'loadeddata', 'canplay']) this.dispatchEvent(new Event(name)); }); }
  async play() {
    if (!this.paused) return;
    this.paused = false; this.dispatchEvent(new Event('playing'));
    setTimeout(() => { this.paused = this.ended = true; this.dispatchEvent(new Event('ended')); }, SOUND_MS);
  }
  pause() { this.paused = true; } remove() {} removeAttribute() {} canPlayType() { return 'maybe'; }
}
const page = () => ({ownerDocument: Object.assign(new EventTarget(), {hidden: false, createElement: () => new Video()}), append() {}});
const text = (out, name, word) => { out.cls('NSString'); out.address(2, name); out.send('string'); out.store(0, word); };
/** Runs the loop until another callback sets `word`, or for so long that it never will. */
const waitFor = (out, word, mode = 'mode') => {
  const {a, call, load} = out, at = a.pc, [low, high] = new Uint32Array(Float64Array.of(TURN_SECONDS).buffer);
  a.movImm(8, TURNS).label(`turn${at}`); load(0, mode); a.li(1, low).li(2, high).movImm(3, 0); call('_CFRunLoopRunInMode');
  load(0, word); a.cmpImm(0, 0).b(`over${at}`, Cond.NE).subsImm(8, 8, 1).b(`turn${at}`, Cond.NE); out.mark(8); a.label(`over${at}`);
};
/** Runs the loop in runs that end after a source until a callback sets `word`; how the last one ended is a digit, 4 for a source. */
const waitForSource = (out, word) => {
  const {a, call, load} = out, at = a.pc, [low, high] = new Uint32Array(Float64Array.of(RUN_SECONDS).buffer);
  a.movImm(8, RUNS).label(`run${at}`); load(0, 'mode'); a.li(1, low).li(2, high).movImm(3, 1); call('_CFRunLoopRunInMode'); a.mov(9, 0);
  load(0, word); a.cmpImm(0, 0).b(`ran${at}`, Cond.NE).subsImm(8, 8, 1).b(`run${at}`, Cond.NE).label(`ran${at}`).mov(0, 9); out.digit();
};
const count = (out, word) => { out.load(0, word); out.a.addImm(0, 0, 1); out.store(0, word); };
/** Plays a sound with an AVAudioPlayer whose delegate is the app's. */
const play = (out, word) => {
  out.cls('AVAudioPlayer'); out.send('alloc'); out.load(2, 'url'); out.a.movImm(3, 0); out.send('open'); out.store(0, word);
  out.load(2, 'made'); out.send('delegate'); out.load(0, word); out.send('play');
};
/** Has the app's `noted:` called for a notification. */
const observe = (out, notification) => {
  const {a, load, selector, send} = out;
  text(out, notification, 'other');
  out.cls('NSNotificationCenter'); send('center'); a.mov(6, 0).subImm(13, 13, 8).movImm(0, 0).str(0, 13, 4); load(0, 'other'); a.str(0, 13, 0);
  a.mov(0, 6); load(2, 'made'); selector(3, 'noted'); send('observe'); a.addImm(13, 13, 8);
};
const systemSound = (out, loop, mode) => {
  const {a, call, address, load} = out;
  load(0, 'url'); address(1, 'sound'); call('_AudioServicesCreateSystemSoundID');
  a.subImm(13, 13, 8).movImm(0, 0).str(0, 13, 0); loop(); a.mov(1, 0); mode(2); load(0, 'sound'); a.la(3, 'finished'); call('_AudioServicesAddSystemSoundCompletion');
  a.addImm(13, 13, 8); out.digit(); load(0, 'sound'); call('_AudioServicesPlaySystemSound');
};
/** Runs an app that does `launched` when it starts and exits with its trail once that returned. */
async function start(launched, functions = {}, options = {}) {
  let refresh;
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('requestAnimationFrame', callback => { if (callback.name === 'finish') refresh = setTimeout(() => callback(performance.now()), FRAME_MS); return 1; });
  const methods = Object.fromEntries(Object.keys(functions).filter(name => name in SELECTORS).map(name => [name, name]));
  const program = appProgram({selectors: SELECTORS, classes: CLASSES, words: WORDS}, out => {
    const {a, call, load} = out;
    out.define('cls', 'Made', () => out.cls('NSObject'), {launched: 'launched', ...methods});
    text(out, 'kCFRunLoopDefaultMode', 'mode'); text(out, 'Private', 'private');
    load(0, 'cls'); call('_NSStringFromClass'); a.mov(3, 0).movImm(0, 0).movImm(1, 0).movImm(2, 0); call('_UIApplicationMain');
  }, {functions: {...functions, launched: out => {
    const {a, call, load, store, send} = out;
    store(0, 'made'); out.make(() => out.cls('UIWindow'), 'window'); send('show');
    out.cls('NSBundle'); send('bundle'); send('path'); a.mov(2, 0); out.cls('NSURL'); send('file'); store(0, 'url');
    launched(out); load(0, 'trail'); call('__exit');
  }}});
  const app = ipa(macho({...program, libraries: [...LIBRARIES, ...['AVFoundation', 'AudioToolbox', 'MediaPlayer'].map(name => `/System/Library/Frameworks/${name}.framework/${name}`)]}));
  const audio = output();
  const {result} = await run(app, {timeoutMs: 15_000, graphics: () => fakeGraphics(() => {}), audioContext: () => audio, ...options}).finally(() => clearTimeout(refresh));
  return result.exitStatus;
}

test('the delegate of an AVAudioPlayer hears once that the sound ended', async () => {
  expect(await start(out => { play(out, 'a'); waitFor(out, 'done'); waitFor(out, 'never'); out.load(0, 'done'); out.digit(); }, {ended: out => count(out, 'done')})).toBe(81);
}, 20_000);
test('a delegate that waits for another sound hears of its end', async () => {
  expect(await start(out => { play(out, 'a'); waitFor(out, 'done'); out.mark(9); }, {
    ended: out => {
      const {a, load} = out;
      a.mov(6, 2); load(0, 'a'); a.cmp(0, 6).b('second', Cond.NE);
      out.mark(1); play(out, 'b'); waitFor(out, 'other'); out.mark(3); out.set('done'); a.b('told').label('second'); out.mark(2); out.set('other'); a.label('told');
    },
  })).toBe(1239);
}, 20_000);
test('a run of a mode that is not a common one tells no delegate', async () => {
  expect(await start(out => { play(out, 'a'); waitFor(out, 'done', 'private'); out.mark(2); waitFor(out, 'done'); }, {ended: out => { out.mark(3); out.set('done'); }})).toBe(823);
}, 20_000);
test.each([
  ['the main run loop', out => out.a.movImm(0, 0), (out, r) => out.a.movImm(r, 0)],
  ['the run loop it asked for', out => out.call('_CFRunLoopGetCurrent'), (out, r) => out.load(r, 'mode')],
])('a system sound tells its end on %s', async (_, loop, mode) => {
  expect(await start(out => { systemSound(out, () => loop(out), r => mode(out, r)); waitFor(out, 'done'); waitFor(out, 'never'); out.load(0, 'done'); out.digit(); },
    {finished: out => count(out, 'done')})).toBe(81);
}, 20_000);
test('a system sound tells its end only in its own mode', async () => {
  expect(await start(out => {
    systemSound(out, () => out.a.movImm(0, 0), r => out.load(r, 'private')); waitFor(out, 'done'); waitFor(out, 'done', 'private');
  }, {finished: out => { out.mark(3); out.set('done'); }})).toBe(83);
}, 20_000);
test('a movie that cannot play ends', async () => {
  expect(await start(out => {
    const {a, load, send} = out;
    observe(out, 'MPMoviePlayerPlaybackDidFinishNotification');
    text(out, 'Private', 'b'); out.cls('NSURL'); load(2, 'b'); send('file'); a.mov(2, 0).mov(7, 0);
    out.cls('MPMoviePlayerController'); send('alloc'); a.mov(2, 7); send('movie'); out.store(0, 'a'); send('play');
    waitFor(out, 'done'); waitFor(out, 'never'); load(0, 'done'); out.digit();
  }, {noted: out => count(out, 'done')})).toBe(81);
}, 20_000);
test.each([
  ['an AVAudioPlayer', out => play(out, 'a')],
  ['a system sound', out => systemSound(out, () => out.a.movImm(0, 0), r => out.a.movImm(r, 0))],
  ['an MPMoviePlayerController', out => {
    observe(out, 'MPMoviePlayerPlaybackDidFinishNotification');
    out.cls('MPMoviePlayerController'); out.send('alloc'); out.load(2, 'url'); out.send('movie'); out.store(0, 'a'); out.send('play');
  }],
  ['an AVPlayer', out => {
    observe(out, 'AVPlayerItemDidPlayToEndTimeNotification');
    out.cls('AVPlayer'); out.load(2, 'url'); out.send('player'); out.store(0, 'a'); out.send('play');
  }],
])('the end of %s is told once and ends a run that returns after a source', async (_, begin) => {
  const told = out => count(out, 'done');
  expect(await start(out => { begin(out); waitForSource(out, 'done'); waitFor(out, 'never'); out.load(0, 'done'); out.digit(); },
    {ended: told, finished: told, noted: told}, {mediaHost: page()})).toBe(481);
}, 20_000);
