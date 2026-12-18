import { returnsStructure } from "../objc/runtime-types";
import { GlkClass } from "./constants";
import type { GlkHost } from "./host";
import { classOf } from "./host";
import { ControllerDriver, FRAME_SELECTOR, FRAME_TARGET, Observer } from "./view-controller-driver";
import { installControllerProperties } from "./view-controller-properties";

const CLASS = GlkClass.ViewController;
const RECT_WORDS = 4;

/** GLKViewController: runs update and display from a display link at the preferred frame rate. */
export function installGLKViewController(host: GlkHost): void {
  host.hostClass(CLASS, "UIViewController");
  host.hostClass(FRAME_TARGET, "NSObject");
  const driver = new ControllerDriver(host);
  const { controllers, targets } = driver;
  const stateOf = (self: number) => driver.stateOf(self);
  const superclass = (selector: string) =>
    host.core.registry.lookup(host.classNamed("UIViewController"), selector);
  host.method(FRAME_TARGET, false, FRAME_SELECTOR, async (proxy) => {
    const controller = targets.get(proxy);
    if (controller !== undefined) await host.send(controller, FRAME_SELECTOR, [proxy]);
  });
  host.method(CLASS, false, FRAME_SELECTOR, async (self) => {
    const state = controllers.get(self);
    if (state) await driver.frame(self, state);
  });
  host.method(CLASS, false, "setView:", async (self, args) => {
    const base = superclass("setView:");
    if (base && typeof base !== "number" && !returnsStructure(base)) await base(self, args);
    await driver.adoptView(self, args(0));
  });
  host.method(CLASS, false, "loadView", async (self) => {
    const bounds = await host.structureOf(
      await host.object(host.classNamed(GlkClass.Screen), "mainScreen"),
      "bounds",
      [],
      RECT_WORDS,
    );
    const view = await host.object(host.alloc(classOf(host, "View")), "initWithFrame:", bounds);
    await host.send(self, "setView:", [host.autorelease(view)]);
  });
  host.method(CLASS, false, "viewWillAppear:", async (self) => {
    const state = stateOf(self);
    await driver.observe(self, state);
    state.appeared = true;
    await driver.start(self, state);
  });
  host.method(CLASS, false, "viewDidDisappear:", async (self) => {
    const state = stateOf(self);
    state.appeared = false;
    await driver.stop(state);
  });
  host.method(CLASS, false, "update", async (self) => {
    const { delegate } = stateOf(self);
    if (delegate) await host.send(delegate, "glkViewControllerUpdate:", [self], true);
  });
  host.method(CLASS, false, "glkView:drawInRect:", () => undefined);
  installControllerProperties(host, {
    stateOf,
    setPaused: (self, state, paused) => driver.setPaused(self, state, paused),
    retime: (state) => driver.retime(state),
  });
  host.method(CLASS, false, Observer.Resign, async (self) => {
    const state = stateOf(self);
    if (!state.pauseOnWillResignActive || state.paused) return;
    state.pausedByApplication = true;
    await driver.setPaused(self, state, true);
  });
  host.method(CLASS, false, Observer.Activate, async (self) => {
    const state = stateOf(self);
    if (!state.resumeOnDidBecomeActive || !state.pausedByApplication) return;
    state.pausedByApplication = false;
    await driver.setPaused(self, state, false);
  });
  host.method(CLASS, false, "dealloc", async (self) => {
    const state = controllers.get(self);
    controllers.delete(self);
    if (state) {
      await driver.stop(state);
      if (state.observing) {
        const center = await host.object(classOf(host, "NotificationCenter"), "defaultCenter");
        await host.send(center, "removeObserver:", [self]);
      }
    }
    await host.deallocAs("UIViewController", self);
  });
}
