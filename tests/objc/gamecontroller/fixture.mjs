import {vi} from 'vite-plus/test';
import {fixture} from '../fixture.mjs';
import {guestValues} from '../guest-values.mjs';
import {floatBits, floatFromBits} from '../../../src/runtime/ios/abi/scalars.ts';

const LAUNCH = 0x7000, NOTE = 0x7010, TOUCH = 0x7020, PLAY = 0x7030, BLOCK = 0x9001;
export const F = floatBits, toFloat = floatFromBits;
const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });

/** The browser's side: a window with the Gamepad API and controllers a test can operate. */
export function browser({api = true} = {}) {
  const list = [null, null, null, null], counts = {reads: 0, listeners: 0};
  const page = new EventTarget(), {addEventListener, removeEventListener} = page;
  if (api) page.navigator = {getGamepads: () => { counts.reads++; return list; }};
  const watched = name => name.startsWith('gamepad');
  page.addEventListener = function (name, ...rest) { counts.listeners += watched(name); addEventListener.call(this, name, ...rest); };
  page.removeEventListener = function (name, ...rest) { counts.listeners -= watched(name); removeEventListener.call(this, name, ...rest); };
  const tell = (type, gamepad) => page.dispatchEvent(Object.assign(new Event(type), {gamepad}));
  return {
    page, list, counts,
    /** Puts a controller in the list, as before the page sees it. */
    add(index = 0, {id = `Pad ${index}`, mapping = 'standard', axes = 4} = {}) {
      return list[index] = {index, id, mapping, connected: true, axes: Array(axes).fill(0), buttons: Array.from({length: 17}, () => ({pressed: false, touched: false, value: 0}))};
    },
    connect(index, options, pad = this.add(index, options)) { tell('gamepadconnected', pad); return pad; },
    disconnect(index = 0) { const pad = list[index]; list[index] = null; tell('gamepaddisconnected', {...pad, connected: false}); },
  };
}
export const press = (pad, index, value = 1) => { pad.buttons[index] = {pressed: value > 0.5, touched: value > 0, value}; };

/** Runs an app that observes both notifications; `launch` runs in its launch method. */
export async function controllerApp(t, {gamepads = browser(), launch = async () => {}, play = async () => {}, noted = async () => {}, options = {}} = {}) {
  const stop = new AbortController(), blocks = new Map(), copies = new Map(), originals = new Map(), events = [], diagnostics = [];
  const document = Object.assign(new EventTarget(), {hidden: false});
  vi.stubGlobal('window', gamepads.page);
  vi.stubGlobal('document', document);
  const screen = Object.assign(new EventTarget(), {style: {}, getBoundingClientRect: () => ({left: 0, top: 0, width: 320, height: 480})});
  const app = {events, diagnostics, gamepads, document, screen, copies, stop};
  const x = await fixture(t, async (pc, args) => {
    if (pc === BLOCK) {
      if (!copies.get(args[0])) throw new Error('A block that is no live copy was called');
      return (await blocks.get(originals.get(args[0]))(...args.slice(1))) ?? 0;
    }
    if (pc === TOUCH) { events.push('touch'); return 0; }
    if (pc === PLAY) { await play(app); return 0; }
    if (pc === NOTE) {
      const name = await app.text(await x.send(args[2], 'name')), controller = await x.send(args[2], 'object');
      events.push(name.includes('Disconnect') ? 'disconnect' : 'connect');
      await noted(app, events.at(-1), controller);
      return 0;
    }
    const center = await x.send(x.cls('NSNotificationCenter'), 'defaultCenter');
    for (const name of ['Connect', 'Disconnect'])
      await x.send(center, 'addObserver:selector:name:object:', args[0], x.sel('note:'), await app.str(`GCControllerDid${name}Notification`), 0);
    const window = app.key = await x.send(await x.send(app.window, 'alloc'), 'initWithFrame:', ...[0, 0, 320, 480].map(F));
    await launch(app);
    await x.send(window, 'makeKeyAndVisible');
    return 1;
  }, new Map(), {diagnostic: (...entry) => { diagnostics.push(entry); }, ...options}, {graphics: () => ({canvas: screen}), signal: stop.signal});
  x.objc.setDispatch({
    // As the block runtime does: a stack block moves to the heap, and a copy of that only counts.
    copy: async block => {
      if (copies.has(block)) { copies.set(block, copies.get(block) + 1); return block; }
      const copy = x.heap.zero(20);
      x.cpu.write(copy, x.cpu.read(block, 20).slice());
      copies.set(copy, 1);
      originals.set(copy, block);
      return copy;
    },
    release: async block => {
      if (!copies.get(block)) throw new Error('A block that is no live copy was released');
      copies.set(block, copies.get(block) - 1);
    },
    pollMain: async () => {},
  });
  app.window = x.instance('Window', [['touchesBegan:withEvent:', TOUCH], ['play:', PLAY]], [], x.cls('UIWindow'));
  x.install({'__objc_classlist': [x.instance('Player', [['application:didFinishLaunchingWithOptions:', LAUNCH], ['note:', NOTE]]), app.window]});
  Object.assign(app, x, guestValues(x), {
    block: run => { const pointer = x.heap.zero(20); x.write(pointer + 12, BLOCK); blocks.set(pointer, run); return pointer; },
    /** The latest heap copy of a block. */
    copyOf: block => [...originals.keys()].findLast(copy => originals.get(copy) === block),
    float: async (self, selector) => toFloat(await x.send(self, selector)),
    /** Runs `use` with an autorelease pool of its own. */
    pool: async use => { const pool = await app.make('NSAutoreleasePool', 'init'); try { return await use(); } finally { await x.send(pool, 'release'); } },
    controllers: () => app.pool(async () => app.list(await x.send(x.cls('GCController'), 'controllers'))),
    /** Follows a path of getters. */
    get: async (self, ...path) => { let result = self; for (const name of path) result = await x.send(result, name); return result; },
    make: async (name, initializer, ...args) => x.send(await x.send(x.cls(name), 'alloc'), initializer, ...args),
    show: async visible => { document.hidden = !visible; document.dispatchEvent(new Event('visibilitychange')); await app.frames(3); },
  });
  app.running = x.f('_UIApplicationMain', 1, 0, 0, await app.str('Player')).catch(error => { if (!stop.signal.aborted) throw error; });
  t.onTestFinished(async () => { stop.abort(); await app.running; vi.unstubAllGlobals(); });
  app.frames = count => Promise.race([app.running, wait(count * 17 + 25)]);
  await app.frames(3);
  return app;
}
