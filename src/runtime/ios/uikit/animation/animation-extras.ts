import { doubleBits, doubleFromBits, floatBits } from "../../abi/scalars";
import type { Curve } from "./timing-functions";
import type { AnimationHost, LayerAnimations } from "./layer-animations";

const BASE = "CAAnimation";
const PROPERTY = "CAPropertyAnimation";
const KEYFRAME = "CAKeyframeAnimation";
const VALUE_FUNCTION = "CAValueFunction";
const DEFAULT_CALCULATION = "linear";

/** What an animation holds besides its timing: kept and read back, not yet part of what is shown. */
interface Config {
  repeatDuration: number;
  timeOffset: number;
  additive: boolean;
  cumulative: boolean;
  texts: Map<string, string>;
  /** Retained Objective-C objects. */
  objects: Map<string, number>;
  /** The retained CGPath of a keyframe animation. */
  path: number;
}
export interface ExtrasAnimationHost extends AnimationHost {
  curve(timingFunction: number): Curve;
  retainGraphics(pointer: number): void;
  releaseGraphics(pointer: number): Promise<void>;
}

const OBJECT_PROPERTIES: readonly (readonly [string, string, string])[] = [
  [BASE, "timingFunction", "setTimingFunction:"],
  [PROPERTY, "valueFunction", "setValueFunction:"],
  [KEYFRAME, "biasValues", "setBiasValues:"],
  [KEYFRAME, "continuityValues", "setContinuityValues:"],
  [KEYFRAME, "tensionValues", "setTensionValues:"],
  [KEYFRAME, "timingFunctions", "setTimingFunctions:"],
];

export function installAnimationExtras(
  host: ExtrasAnimationHost,
  animations: LayerAnimations,
): void {
  const configs = new Map<number, Config>();
  const config = (self: number): Config => {
    let value = configs.get(self);
    if (!value)
      configs.set(
        self,
        (value = {
          repeatDuration: 0,
          timeOffset: 0,
          additive: false,
          cumulative: false,
          texts: new Map(),
          objects: new Map(),
          path: 0,
        }),
      );
    return value;
  };
  animations.onDestroy.push(async (pointer) => {
    const value = configs.get(pointer);
    configs.delete(pointer);
    if (!value) return;
    for (const object of value.objects.values()) if (object) await host.release(object);
    if (value.path) await host.releaseGraphics(value.path);
  });
  installTimingProperties(host, animations, config);
  installFlags(host, config);
  installObjects(host, animations, config);
  installKeyframe(host, config);
  installValueFunctions(host);
}

type ConfigOf = (self: number) => Config;

function installTimingProperties(
  host: ExtrasAnimationHost,
  animations: LayerAnimations,
  config: ConfigOf,
): void {
  const state = (self: number) => animations.state(self);
  host.method(BASE, false, "autoreverses", (self) => Number(state(self).schedule.autoreverses));
  host.method(BASE, false, "repeatCount", (self) => floatBits(state(self).schedule.repeatCount));
  host.method(BASE, false, "fillMode", (self) => host.string(state(self).fillMode));
  for (const key of ["repeatDuration", "timeOffset"] as const) {
    host.method(BASE, false, key, (self) => doubleBits(config(self)[key]));
    host.method(BASE, false, `set${key.charAt(0).toUpperCase()}${key.slice(1)}:`, (self, args) => {
      const value = doubleFromBits(args(0), args(1));
      config(self)[key] = Number.isFinite(value) ? value : 0;
    });
  }
  host.method(BASE, false, "shouldArchiveValueForKey:", () => 1);
  host.method(BASE, true, "defaultValueForKey:", () => 0);
  host.method(BASE, false, "runActionForKey:object:arguments:", (self, args) =>
    args(1) ? animations.add(args(1), self, args(0) ? host.text(args(0)) : "") : undefined,
  );
}

function installFlags(host: ExtrasAnimationHost, config: ConfigOf): void {
  for (const [key, getter, setter] of [
    ["additive", "isAdditive", "setAdditive:"],
    ["cumulative", "isCumulative", "setCumulative:"],
  ] as const) {
    host.method(PROPERTY, false, getter, (self) => Number(config(self)[key]));
    host.method(PROPERTY, false, setter, (self, args) => {
      config(self)[key] = Boolean(args(0));
    });
  }
}

function installObjects(
  host: ExtrasAnimationHost,
  animations: LayerAnimations,
  config: ConfigOf,
): void {
  for (const [className, getter, setter] of OBJECT_PROPERTIES) {
    host.method(className, false, getter, (self) => config(self).objects.get(getter) ?? 0);
    host.method(className, false, setter, async (self, args) => {
      const { objects } = config(self),
        previous = objects.get(getter) ?? 0;
      objects.set(getter, args(0) ? host.retain(args(0)) : 0);
      if (getter === "timingFunction") animations.time(self, { curve: host.curve(args(0)) });
      if (previous) await host.release(previous);
    });
  }
}

function installKeyframe(host: ExtrasAnimationHost, config: ConfigOf): void {
  for (const [getter, setter, initial] of [
    ["calculationMode", "setCalculationMode:", DEFAULT_CALCULATION],
    ["rotationMode", "setRotationMode:", ""],
  ] as const) {
    host.method(KEYFRAME, false, getter, (self) => {
      const text = config(self).texts.get(getter) ?? initial;
      return text ? host.string(text) : 0;
    });
    host.method(KEYFRAME, false, setter, (self, args) => {
      if (args(0)) config(self).texts.set(getter, host.text(args(0)));
      else config(self).texts.delete(getter);
    });
  }
  host.method(KEYFRAME, false, "path", (self) => config(self).path);
  host.method(KEYFRAME, false, "setPath:", async (self, args) => {
    const value = config(self),
      previous = value.path;
    if (args(0)) host.retainGraphics(args(0));
    value.path = args(0);
    if (previous) await host.releaseGraphics(previous);
  });
}

function installValueFunctions(host: ExtrasAnimationHost): void {
  host.hostClass(VALUE_FUNCTION, "NSObject");
  const names = new Map<number, string>();
  host.method(VALUE_FUNCTION, true, "functionWithName:", (self, args) => {
    if (!args(0)) return 0;
    const pointer = host.alloc(self);
    names.set(pointer, host.text(args(0)));
    return host.autorelease(pointer);
  });
  host.method(VALUE_FUNCTION, false, "name", (self) => {
    const name = names.get(self);
    return name ? host.string(name) : 0;
  });
  host.method(VALUE_FUNCTION, false, "dealloc", (self) => {
    names.delete(self);
    host.destroy(self);
  });
}
