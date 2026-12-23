import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';

export const Guest = {Launch:0x6ff0, Block:0x7011, Ended:0x7000};

/** Runs an app whose delegate answers each selector in `selectors` and records every callback; `gate` finds a host gate by its address. */
export async function serviceApp(t, selectors = [], options = {}, gate = () => undefined) {
  const calls = [], hooks = new Map(), stop = new AbortController(), state = {observer:0, root:0};
  const x = await fixture(t, async (pc, args) => {
    if (pc === Guest.Launch) {
      state.observer = args[0];
      const window = await x.send(await x.send(x.cls('UIWindow'),'alloc'),'init');
      state.root = await x.send(await x.send(x.cls('UIViewController'),'alloc'),'init');
      await x.send(window,'setRootViewController:',state.root);
      await x.send(window,'makeKeyAndVisible');
      return 1;
    }
    const gated = gate(pc);
    if (gated) return gated(args);
    const answer = await hooks.get(pc)?.(args);
    calls.push([pc, args]);
    return typeof answer === 'number' ? answer : 0;
  }, new Map(), options, {graphics: () => ({canvas:Object.assign(new EventTarget(),{style:{}})}), signal:stop.signal});
  const values = guestValues(x);
  const delegate = x.instance('Observer', [['application:didFinishLaunchingWithOptions:',Guest.Launch], ...selectors.map((name, index) => [name, Guest.Ended + 0x10 * (index + 1)])]);
  x.install({'__objc_classlist':[delegate]});
  const running = x.f('_UIApplicationMain',1,0,0,await values.str('Observer')).catch(error => { if (!stop.signal.aborted) throw error; });
  const turn = () => Promise.race([running, new Promise(resolve => setTimeout(resolve, 80))]);
  t.onTestFinished(async () => { stop.abort(); await running; });
  await turn();
  const make = async (name, initializer = 'init', ...args) => x.send(await x.send(x.cls(name),'alloc'), initializer, ...args);
  const selectorFor = index => Guest.Ended + 0x10 * (index + 1);
  /** A completion block whose arguments end up in `seen`. */
  const block = () => {
    const pointer = x.heap.zero(20), seen = [];
    x.write(pointer + 12, Guest.Block);
    return {pointer, seen};
  };
  x.objc.setDispatch({copy: async value => value, release: async () => {}, pollMain: async () => {}});
  return {...x, ...values, calls, hooks, turn, state, make, block, selectorFor};
}
