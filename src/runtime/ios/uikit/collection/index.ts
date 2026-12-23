import type { IndexPaths } from "../../foundation/index-paths";
import { callImplementation } from "../../objc/registrars";
import type { ScrollViews } from "../scroll/state";
import { classPointer, NO_ARGUMENTS, type UiContext } from "../touch/context";
import type { TouchControlHost } from "../touch/ui-host";
import { installNibClass } from "../nib/uinib";
import { LayoutAttributes } from "./attributes";
import { CollectionBindings } from "./bindings";
import { installCollectionControllers } from "./controller";
import { FlowBindings } from "./flow-layout";
import type { CollectionHost } from "./host";
import { LayoutBindings } from "./layout";
import { LayoutStates } from "./layout-state";
import { CollectionClass } from "./names";
import { CollectionQueries } from "./queries";
import { Reusables } from "./reusable";
import { CollectionSelection } from "./selection";
import { TransitionLayouts } from "./transition-layout";
import { UpdateItems } from "./update-items";
import { CollectionViews } from "./views";

const VIEW_CLASS = "UIView";

function collectionHost(ctx: UiContext, host: TouchControlHost): CollectionHost {
  const { helpers, kit, collections, lookup, names } = ctx;
  return {
    ...host,
    classNamed: (name) => classPointer(names, name),
    implementation: (className, selector) => {
      const found = lookup(classPointer(names, className), selector);
      return (self) => callImplementation(found, self, NO_ARGUMENTS);
    },
    responds: helpers.responds,
    parent: (pointer) => kit.data(pointer).parent,
    touchPoint: helpers.touchPoint,
    array: collections.array,
    items: collections.items,
    screenSize: () => [ctx.phoneScreen.width, ctx.phoneScreen.height],
    callBlock: ctx.callBlock,
    sendStructure: ctx.sendStructure,
    decodeView: async (self, coder) =>
      Number(
        await callImplementation(
          lookup(classPointer(names, VIEW_CLASS), "initWithCoder:"),
          self,
          (index) => (index === 0 ? coder : NO_ARGUMENTS(index)),
        ),
      ),
  };
}

/** UICollectionView, its layouts, attributes, cells and controller. */
export function installCollectionViews(
  ctx: UiContext,
  uiHost: TouchControlHost,
  paths: IndexPaths,
  scrolls: ScrollViews,
): void {
  const host = collectionHost(ctx, uiHost);
  host.hostClass(CollectionClass.View, "UIScrollView");
  host.hostClass(CollectionClass.Reusable, "UIView");
  host.hostClass(CollectionClass.Cell, CollectionClass.Reusable);
  host.hostClass(CollectionClass.Layout, "NSObject");
  host.hostClass(CollectionClass.Flow, CollectionClass.Layout);
  host.hostClass(CollectionClass.Attributes, "NSObject");
  host.hostClass(CollectionClass.Controller, "UIViewController");
  const attributes = new LayoutAttributes(host, paths),
    reusables = new Reusables(host, attributes),
    layouts = new LayoutStates(),
    views = new CollectionViews(host, attributes, reusables, layouts, paths, scrolls),
    selection = new CollectionSelection(views),
    items = new UpdateItems(host, (path) => paths.create(path)),
    bindings = new CollectionBindings(views, selection, items);
  items.install();
  attributes.install();
  reusables.install();
  new LayoutBindings(host, layouts, views).install();
  new FlowBindings(host, layouts, views, attributes).install();
  bindings.install();
  new TransitionLayouts(views, { copy: ctx.copyBlock, release: ctx.releaseBlock }).install();
  new CollectionQueries(views, selection, (selector, body) =>
    bindings.method(selector, body),
  ).install();
  installNibClass(ctx);
  installCollectionControllers(ctx);
}
