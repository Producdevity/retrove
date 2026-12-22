import { doubleBits, doubleFromBits } from "../../abi/scalars";
import { SkClass } from "../constants";
import { Properties, type SkHost } from "../host";
import type { NodeStore } from "../nodes/store";
import type { ActionObjects } from "./action-objects";
import { installActionFactories } from "./factories";
import type { ActionScheduler } from "./scheduler";
import { copySpec, reversedSpec, type ActionSpec } from "./spec";

/** SKAction, except for its class methods. */
function installActionObject(host: SkHost, actions: ActionObjects): void {
  const CLASS = SkClass.Action;
  const properties = new Properties<ActionSpec>(host, CLASS, (self) => actions.spec(self));
  properties.float(
    "speed",
    (spec) => spec.speed,
    (spec, speed) => {
      spec.speed = speed;
    },
  );
  properties.integer(
    "timingMode",
    (spec) => spec.timing,
    (spec, timing) => {
      spec.timing = timing;
    },
  );
  host.method(CLASS, false, "duration", (self) => doubleBits(actions.spec(self).duration));
  host.method(CLASS, false, "setDuration:", (self, args) => {
    actions.spec(self).duration = Math.max(0, doubleFromBits(args(0), args(1)));
  });
  host.method(CLASS, false, "reversedAction", async (self) =>
    host.autorelease(await actions.derive(self, (spec) => reversedSpec(copySpec(spec)))),
  );
  host.method(CLASS, false, "copyWithZone:", (self) => actions.copy(self));
  host.method(CLASS, false, "dealloc", async (self) => {
    await actions.forget(self);
    await host.deallocAs("NSObject", self);
  });
}

/** SKNode's methods that run, find and remove actions. */
function installNodeActions(
  host: SkHost,
  store: NodeStore,
  actions: ActionObjects,
  scheduler: ActionScheduler,
): void {
  const CLASS = SkClass.Node;
  const optionalText = (string: number) => (string ? host.text(string) : undefined);
  const run = (self: number, action: number, key?: string, completion = 0) =>
    scheduler.run(store.of(self), copySpec(actions.spec(action)), { key, action, completion });
  host.method(CLASS, false, "runAction:", (self, args) => run(self, args(0)));
  host.method(CLASS, false, "runAction:withKey:", (self, args) =>
    run(self, args(0), optionalText(args(1))),
  );
  host.method(CLASS, false, "runAction:completion:", (self, args) =>
    run(self, args(0), undefined, args(1)),
  );
  host.method(CLASS, false, "hasActions", (self) => Number(store.of(self).actions.length > 0));
  host.method(CLASS, false, "actionForKey:", async (self, args) => {
    const runner = scheduler.find(store.of(self), host.text(args(0)));
    if (!runner) return 0;
    runner.handle ||= await actions.derive(runner.action, () => runner.spec);
    return runner.handle;
  });
  host.method(CLASS, false, "removeActionForKey:", (self, args) =>
    scheduler.removeKey(store.of(self), host.text(args(0))),
  );
  host.method(CLASS, false, "removeAllActions", (self) => scheduler.removeAll(store.of(self)));
}

export function installActions(
  host: SkHost,
  store: NodeStore,
  actions: ActionObjects,
  scheduler: ActionScheduler,
): void {
  installActionFactories(host, actions);
  installActionObject(host, actions);
  installNodeActions(host, store, actions, scheduler);
}
