import { Argument } from "../objc/host";
import { BOOL_MASK, GlkClass } from "./constants";
import type { GlkHost } from "./host";
import { FORMAT_PROPERTIES, type ViewState } from "./view-state";

/** The GLKView properties that are plain state. */
export function installViewProperties(host: GlkHost, stateOf: (view: number) => ViewState): void {
  const CLASS = GlkClass.View;
  host.method(CLASS, false, "delegate", (self) => stateOf(self).delegate);
  host.method(CLASS, false, "setDelegate:", (self, args) => {
    stateOf(self).delegate = args(Argument.First);
  });
  host.method(CLASS, false, "enableSetNeedsDisplay", (self) =>
    Number(stateOf(self).enableSetNeedsDisplay),
  );
  host.method(CLASS, false, "setEnableSetNeedsDisplay:", (self, args) => {
    stateOf(self).enableSetNeedsDisplay = Boolean(args(Argument.First) & BOOL_MASK);
  });
  for (const [getter, setter, key] of FORMAT_PROPERTIES) {
    host.method(CLASS, false, getter, (self) => stateOf(self)[key]);
    host.method(CLASS, false, setter, (self, args) => {
      const state = stateOf(self);
      if (state[key] === args(Argument.First)) return;
      state[key] = args(Argument.First);
      state.stale = true;
      if (key === "colorFormat") state.propertiesApplied = false;
    });
  }
}
