import type { ObjcCore } from "./core";

const BUNDLE = "NSBundle";
/** The application bundle's NSBundle; the rest of NSBundle lives with Foundation. */
export function installBundleMethods(core: ObjcCore): void {
  const { registry, ownership, late } = core;
  const { method } = registry;
  let bundle: number | undefined;
  const mainBundle = () => (bundle ??= ownership.alloc(registry.names.get(BUNDLE) ?? 0));
  method(BUNDLE, true, "mainBundle", mainBundle);
  method(BUNDLE, true, "bundleForClass:", (_, args) =>
    registry.classes.has(args(0)) ? mainBundle() : 0,
  );
  method(BUNDLE, false, "loadNibNamed:owner:options:", (self, args) =>
    late.nibs().named(core.strings.text(args(0)), args(1), self),
  );
}
