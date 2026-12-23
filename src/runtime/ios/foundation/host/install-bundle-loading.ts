import { Argument } from "../../objc/host";
import { BundleKey } from "../bundle";
import { ErrorField } from "../errors";
import { BUNDLE_CLASS, type BundleState } from "./bundle-state";
import { ErrorDomain } from "./constants";
import { isSystemBundle } from "./system-bundles";
import type { FoundationContext } from "./types";

/** NSFileNoSuchFileError and NSExecutableLoadError. */
const CocoaError = { NoSuchFile: 4, NotLoadable: 3587 } as const;

/** The code of the app and of the system runs; iOS does not load code from the bundles of an app either. */
export function installBundleLoading(ctx: FoundationContext, state: BundleState): void {
  const { method } = ctx;
  const load = async (self: number, output: number): Promise<number> => {
    const path = state.pathOf(self);
    if (state.isMain(path) || isSystemBundle(path)) return 1;
    if (!output) return 0;
    const named = await state.infoString(path, BundleKey.Executable);
    const error = ctx.alloc(ctx.h.classPointer("NSError"));
    ctx.write(error + ErrorField.Code, named ? CocoaError.NotLoadable : CocoaError.NoSuchFile);
    ctx.write(error + ErrorField.Domain, ctx.retain(ctx.string(ErrorDomain.Cocoa)));
    ctx.write(output, ctx.autorelease(error));
    return 0;
  };
  for (const selector of ["isLoaded", "load"])
    method(BUNDLE_CLASS, false, selector, (self) => load(self, 0));
  for (const selector of ["loadAndReturnError:", "preflightAndReturnError:"])
    method(BUNDLE_CLASS, false, selector, (self, args) => load(self, args(Argument.First)));
  method(BUNDLE_CLASS, false, "unload", () => 0);
}
