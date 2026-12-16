import { doubleBits, doubleFromBits, floatBits, floatFromBits } from "../../abi/scalars";
import {
  AnimationSymbols,
  LayerAnimations,
  ObjectValue,
  type AnimationHost,
} from "./layer-animations";
import type { Curve } from "./timing-functions";

const AnimationClass = {
  Base: "CAAnimation",
  Property: "CAPropertyAnimation",
  Basic: "CABasicAnimation",
  Keyframe: "CAKeyframeAnimation",
  Group: "CAAnimationGroup",
} as const;
const LAYER_CLASS = "CALayer";
const DEFAULT_DURATION = 0.25;
interface AnimationMethodsHost extends AnimationHost {
  curve(timingFunction: number): Curve;
}

export function installBasicAnimations(host: AnimationMethodsHost): LayerAnimations {
  host.hostClass(AnimationClass.Base, "NSObject");
  host.hostClass(AnimationClass.Property, AnimationClass.Base);
  host.hostClass(AnimationClass.Basic, AnimationClass.Property);
  host.hostClass(AnimationClass.Keyframe, AnimationClass.Property);
  host.hostClass(AnimationClass.Group, AnimationClass.Base);
  const animations = new LayerAnimations(host);
  installFactories(host, animations);
  installTiming(host, animations);
  installValues(host, animations);
  installKeyValues(host, animations);
  installLayerAnimations(host, animations);
  return animations;
}

function installFactories(host: AnimationMethodsHost, animations: LayerAnimations): void {
  host.method(AnimationClass.Base, true, "animation", (self) => host.autorelease(host.alloc(self)));
  host.method(AnimationClass.Property, true, "animationWithKeyPath:", (self, args) => {
    const pointer = host.alloc(self);
    animations.state(pointer).keyPath = args(0) ? host.text(args(0)) : "";
    return host.autorelease(pointer);
  });
  host.method(AnimationClass.Base, false, "dealloc", (self) => animations.destroy(self));
}

function installTiming(host: AnimationMethodsHost, animations: LayerAnimations): void {
  const schedule = (self: number) => animations.state(self).schedule;
  host.method(AnimationClass.Base, false, "duration", (self) =>
    doubleBits(schedule(self).duration),
  );
  host.method(AnimationClass.Base, false, "setDuration:", (self, args) => {
    const value = doubleFromBits(args(0), args(1));
    animations.time(self, {
      duration: Number.isFinite(value) && value > 0 ? value : DEFAULT_DURATION,
    });
  });
  host.method(AnimationClass.Base, false, "beginTime", (self) =>
    doubleBits(animations.state(self).beginTime),
  );
  host.method(AnimationClass.Base, false, "setBeginTime:", (self, args) => {
    const value = doubleFromBits(args(0), args(1));
    animations.state(self).beginTime = Number.isFinite(value) ? value : 0;
  });
  host.method(AnimationClass.Base, false, "speed", (self) => floatBits(schedule(self).speed));
  host.method(AnimationClass.Base, false, "setSpeed:", (self, args) =>
    animations.time(self, { speed: floatFromBits(args(0)) }),
  );
  host.method(AnimationClass.Base, false, "setRepeatCount:", (self, args) => {
    const value = floatFromBits(args(0));
    animations.time(self, { repeatCount: value > 0 ? value : 0 });
  });
  host.method(AnimationClass.Base, false, "setAutoreverses:", (self, args) =>
    animations.time(self, { autoreverses: Boolean(args(0)) }),
  );
  host.method(AnimationClass.Base, false, "setTimingFunction:", (self, args) =>
    animations.time(self, { curve: host.curve(args(0)) }),
  );
  host.method(AnimationClass.Base, false, "isRemovedOnCompletion", (self) =>
    Number(animations.state(self).removedOnCompletion),
  );
  host.method(AnimationClass.Base, false, "setRemovedOnCompletion:", (self, args) => {
    animations.state(self).removedOnCompletion = Boolean(args(0));
  });
  host.method(AnimationClass.Base, false, "setFillMode:", (self, args) => {
    animations.state(self).fillMode = args(0)
      ? host.text(args(0))
      : AnimationSymbols._kCAFillModeRemoved;
  });
}

function installValues(host: AnimationMethodsHost, animations: LayerAnimations): void {
  host.method(AnimationClass.Property, false, "keyPath", (self) =>
    animations.state(self).keyPath ? host.string(animations.state(self).keyPath) : 0,
  );
  host.method(AnimationClass.Property, false, "setKeyPath:", (self, args) => {
    animations.state(self).keyPath = args(0) ? host.text(args(0)) : "";
  });
  host.method(AnimationClass.Keyframe, false, "path", () => 0);
  for (const key of ObjectValue) {
    const className = key === "animations" ? AnimationClass.Group : AnimationClass.Base;
    const name = `${key.charAt(0).toUpperCase()}${key.slice(1)}`;
    host.method(className, false, key, (self) => animations.state(self)[key]);
    host.method(className, false, `set${name}:`, (self, args) =>
      animations.setObject(self, key, args(0)),
    );
  }
}

/** Apps label animations with their own keys to recognise them in the delegate callbacks. */
function installKeyValues(host: AnimationMethodsHost, animations: LayerAnimations): void {
  host.method(AnimationClass.Base, false, "setValue:forKey:", (self, args) =>
    args(1) ? animations.attach(self, host.text(args(1)), args(0)) : undefined,
  );
  host.method(AnimationClass.Base, false, "valueForKey:", (self, args) =>
    args(0) ? (animations.state(self).extra.get(host.text(args(0))) ?? 0) : 0,
  );
}

function installLayerAnimations(host: AnimationMethodsHost, animations: LayerAnimations): void {
  host.method(LAYER_CLASS, false, "addAnimation:forKey:", (self, args) =>
    args(0) ? animations.add(self, args(0), args(1) ? host.text(args(1)) : "") : undefined,
  );
  host.method(LAYER_CLASS, false, "removeAnimationForKey:", (self, args) =>
    animations.remove(self, args(0) ? host.text(args(0)) : ""),
  );
  host.method(LAYER_CLASS, false, "removeAllAnimations", (self) => animations.remove(self));
  host.method(LAYER_CLASS, false, "animationForKey:", (self, args) =>
    args(0) ? animations.find(self, host.text(args(0))) : 0,
  );
}
