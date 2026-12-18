import { doubleBits, doubleFromBits, floatBits, floatFromBits } from "../abi/scalars";
import type { FoundationHost } from "../objc/host";
import { AnimationSymbols } from "./animation/layer-animations";

const CLASS = "CALayer";
export interface LayerTiming {
  beginTime: number;
  duration: number;
  timeOffset: number;
  speed: number;
  repeatCount: number;
  repeatDuration: number;
  autoreverses: boolean;
  fillMode: string;
}
interface LayerTimingHost extends Pick<FoundationHost, "method" | "text" | "string"> {
  view(pointer: number): { timing?: LayerTiming };
}

/** CALayer's CAMediaTiming values. Layers follow the global clock here, so these are only kept. */
export function installLayerTiming(host: LayerTimingHost): void {
  const timing = (self: number): LayerTiming =>
    (host.view(self).timing ??= {
      beginTime: 0,
      duration: 0,
      timeOffset: 0,
      speed: 1,
      repeatCount: 0,
      repeatDuration: 0,
      autoreverses: false,
      fillMode: AnimationSymbols._kCAFillModeRemoved,
    });
  for (const [getter, setter] of [
    ["beginTime", "setBeginTime:"],
    ["duration", "setDuration:"],
    ["timeOffset", "setTimeOffset:"],
    ["repeatDuration", "setRepeatDuration:"],
  ] as const) {
    host.method(CLASS, false, getter, (self) => doubleBits(timing(self)[getter]));
    host.method(CLASS, false, setter, (self, args) => {
      timing(self)[getter] = doubleFromBits(args(0), args(1));
    });
  }
  for (const [getter, setter] of [
    ["speed", "setSpeed:"],
    ["repeatCount", "setRepeatCount:"],
  ] as const) {
    host.method(CLASS, false, getter, (self) => floatBits(timing(self)[getter]));
    host.method(CLASS, false, setter, (self, args) => {
      timing(self)[getter] = floatFromBits(args(0));
    });
  }
  host.method(CLASS, false, "autoreverses", (self) => Number(timing(self).autoreverses));
  host.method(CLASS, false, "setAutoreverses:", (self, args) => {
    timing(self).autoreverses = Boolean(args(0));
  });
  host.method(CLASS, false, "fillMode", (self) => host.string(timing(self).fillMode));
  host.method(CLASS, false, "setFillMode:", (self, args) => {
    timing(self).fillMode = args(0) ? host.text(args(0)) : AnimationSymbols._kCAFillModeRemoved;
  });
}
