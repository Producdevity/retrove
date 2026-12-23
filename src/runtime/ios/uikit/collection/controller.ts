import { floatBits } from "../../abi/scalars";
import { callImplementation } from "../../objc/registrars";
import { Argument, type HostMethod } from "../../objc/host";
import { objectResult } from "../host";
import { classPointer, type UiContext } from "../touch/context";
import { CollectionClass } from "./names";

const LAYOUT = "collectionViewLayout";
const SHARES = "useLayoutToLayoutNavigationTransitions";
const CLEARS = "clearsSelectionOnViewWillAppear";

/** UICollectionViewController: a view controller whose view is a collection view it serves. */
export function installCollectionControllers(ctx: UiContext): void {
  const { stored, send } = ctx,
    method = (selector: string, body: HostMethod) =>
      ctx.method(CollectionClass.Controller, false, selector, body);
  method("initWithCollectionViewLayout:", async (self, args) => {
    await stored.hold(self, LAYOUT, args(Argument.First));
    return objectResult(await send(self, "initWithNibName:bundle:", [0, 0]));
  });
  const inherited = ctx.lookup(classPointer(ctx.names, CollectionClass.Controller), "dealloc");
  method("dealloc", async (self, args) => {
    await stored.dispose(self);
    return callImplementation(inherited, self, args);
  });
  method("collectionViewLayout", async (self) => {
    const view = ctx.state.controllerViews.get(self);
    return view ? objectResult(await send(view, "collectionViewLayout")) : stored.get(self, LAYOUT);
  });
  method("loadView", async (self) => {
    const { width, height } = ctx.phoneScreen,
      view = objectResult(
        await send(
          ctx.alloc(classPointer(ctx.names, CollectionClass.View)),
          "initWithFrame:collectionViewLayout:",
          [...[0, 0, width, height].map(floatBits), stored.get(self, LAYOUT)],
        ),
      );
    await send(view, "setDataSource:", [self]);
    await send(view, "setDelegate:", [self]);
    await send(self, "setView:", [ctx.autorelease(view)]);
  });
  method("collectionView", (self) => send(self, "view"));
  method("setCollectionView:", (self, args) => send(self, "setView:", [args(Argument.First)]));
  method(CLEARS, (self) => stored.get(self, CLEARS, 1));
  method("setClearsSelectionOnViewWillAppear:", (self, args) => {
    stored.set(self, CLEARS, args(Argument.First) ? 1 : 0);
  });
  method(SHARES, (self) => stored.get(self, SHARES));
  method("setUseLayoutToLayoutNavigationTransitions:", (self, args) => {
    stored.set(self, SHARES, args(Argument.First) ? 1 : 0);
  });
  method("viewWillAppear:", async (self) => {
    const view = ctx.state.controllerViews.get(self);
    if (!view || !stored.get(self, CLEARS, 1)) return;
    const selected = ctx.collections.items(
      objectResult(await send(view, "indexPathsForSelectedItems")),
    );
    for (const path of selected) await send(view, "deselectItemAtIndexPath:animated:", [path, 0]);
  });
}
