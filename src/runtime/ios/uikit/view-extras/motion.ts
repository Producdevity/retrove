import { Argument } from "../../objc/host";
import { installInstanceValues } from "../../objc/instance-values";
import type { UiContext } from "../touch/context";

const EFFECT = "UIMotionEffect";
const GROUP = "UIMotionEffectGroup";
const INTERPOLATING = "UIInterpolatingMotionEffect";
const VIEW = "UIView";
const EFFECTS = "motionEffects";

/**
 * Motion effects react to the device's tilt, which a browser page cannot read as the phone does.
 * The effects are kept and report no offsets, so views stay where the app put them.
 */
export function installMotionEffects(ctx: UiContext): void {
  const { method, hostClass, stored, collections } = ctx;
  const host = { method, retain: ctx.retain, release: ctx.releaseFromHost, destroy: ctx.destroy };
  hostClass(EFFECT, "NSObject");
  hostClass(GROUP, EFFECT);
  hostClass(INTERPOLATING, EFFECT);
  for (const name of [EFFECT, GROUP, INTERPOLATING]) {
    method(name, false, "init", (self) => self);
    method(name, false, "initWithCoder:", (self) => self);
  }
  method(EFFECT, false, "keyPathsAndRelativeValuesForViewerOffset:", () => 0);
  installInstanceValues(host, GROUP, { objects: [EFFECTS] }, (self) => ctx.destroy(self));
  const values = installInstanceValues(
    host,
    INTERPOLATING,
    { objects: ["keyPath", "minimumRelativeValue", "maximumRelativeValue"], words: { type: 0 } },
    (self) => ctx.destroy(self),
  );
  method(INTERPOLATING, false, "initWithKeyPath:type:", async (self, args) => {
    await values.hold(self, "keyPath", args(Argument.First));
    values.set(self, "type", args(Argument.Second));
    return self;
  });
  stored.install(VIEW, [{ kind: "object", name: EFFECTS }]);
  const change = async (self: number, edit: (effects: number[]) => number[]) => {
    const current = stored.get(self, EFFECTS);
    await stored.hold(
      self,
      EFFECTS,
      collections.array(edit(current ? [...collections.items(current)] : [])),
    );
  };
  method(VIEW, false, "addMotionEffect:", (self, args) =>
    change(self, (effects) => [...effects, args(Argument.First)]),
  );
  method(VIEW, false, "removeMotionEffect:", (self, args) =>
    change(self, (effects) => effects.filter((effect) => effect !== args(Argument.First))),
  );
}
