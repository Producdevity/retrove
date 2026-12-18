import { floatFromBits } from "../../abi/scalars";
import { Argument, type HostMethod } from "../../objc/host";
import { callImplementation } from "../../objc/registrars";
import { objectResult } from "../host";
import { classPointer, type UiContext } from "../touch/context";
import { CLASS, Option, Spine, Style } from "./constants";
import { PageControllers } from "./controller";
import { setPages } from "./slide";
import { pageState } from "./state";

const CONTROLLER = "UIViewController";
const NOT_GIVEN = -1;
const REQUIRED_PAGES = 1;

async function options(ctx: UiContext, dictionary: number): Promise<[number, number]> {
  const value = async (key: string) =>
    dictionary ? objectResult(await ctx.send(dictionary, "objectForKey:", [ctx.string(key)])) : 0;
  const spine = await value(Option.Spine),
    spacing = await value(Option.Spacing);
  return [
    spine ? Number(await ctx.send(spine, "integerValue")) : NOT_GIVEN,
    spacing ? floatFromBits(Number(await ctx.send(spacing, "floatValue"))) : 0,
  ];
}

function installProperties(
  ctx: UiContext,
  pages: PageControllers,
  method: (selector: string, body: HostMethod) => void,
): void {
  const state = (self: number) => pages.get(self);
  for (const [getter, field] of [
    ["delegate", "delegate"],
    ["dataSource", "dataSource"],
  ] as const) {
    method(getter, (self) => state(self)[field]);
    method(`set${getter.charAt(0).toUpperCase()}${getter.slice(1)}:`, async (self, args) => {
      state(self)[field] = args(Argument.First);
      if (field === "dataSource") await pages.indicator(self);
    });
  }
  method("transitionStyle", (self) => state(self).style);
  method("navigationOrientation", (self) => state(self).orientation);
  method("spineLocation", (self) => state(self).spine);
  method("isDoubleSided", (self) => Number(state(self).doubleSided));
  method("setDoubleSided:", (self, args) => {
    state(self).doubleSided = Boolean(args(Argument.First));
  });
  method("viewControllers", (self) => {
    const { pages: all, current } = state(self),
      visible = all[current];
    return pages.list(visible ? [visible] : []);
  });
  method("gestureRecognizers", async (self) => {
    const scroll = state(self).scroll;
    return scroll ? objectResult(await ctx.send(scroll, "gestureRecognizers")) : pages.list([]);
  });
}

function installScrollDelegate(
  pages: PageControllers,
  method: (selector: string, body: HostMethod) => void,
): void {
  method("scrollViewDidScroll:", (self) => pages.scrolled(self));
  method("scrollViewDidEndDecelerating:", (self) => pages.settle(self));
  method("scrollViewDidEndDragging:willDecelerate:", (self, args) =>
    args(Argument.Second) ? undefined : pages.settle(self),
  );
  method("scrollViewDidEndScrollingAnimation:", async (self) => {
    const sliding = pages.get(self).sliding;
    if (sliding) await sliding.finish(false);
  });
}

/** UIPageViewController: pages come from a data source and slide in a paging scroll view. */
export function installPageViewControllers(ctx: UiContext): void {
  const pages = new PageControllers(ctx),
    method = (selector: string, body: HostMethod) => ctx.method(CLASS, false, selector, body);
  ctx.hostClass(CLASS, CONTROLLER);
  const inherited = ctx.lookup(classPointer(ctx.names, CLASS), "dealloc");
  method("initWithTransitionStyle:navigationOrientation:options:", async (self, args) => {
    const [spine, spacing] = await options(ctx, args(Argument.Third)),
      style = args(Argument.First);
    if (spine === Spine.Mid)
      pages.refuse("Two-page spreads (UIPageViewControllerSpineLocationMid) are not supported.");
    const state = pageState(style, args(Argument.Second), spacing);
    if (spine !== NOT_GIVEN && style === Style.PageCurl) state.spine = spine;
    pages.states.set(self, state);
    return self;
  });
  method("init", (self) => {
    pages.get(self);
    return self;
  });
  method("loadView", (self) => pages.load(self));
  method("viewDidLayoutSubviews", (self) => pages.place(self));
  method("setViewControllers:direction:animated:completion:", async (self, args) => {
    const given = [...ctx.collections.items(args(Argument.First))];
    if (given.length !== REQUIRED_PAGES || !given[0])
      pages.refuse(
        `The number of view controllers provided (${given.length}) doesn't match the number required (${REQUIRED_PAGES}) for the requested spine location`,
      );
    const [next = 0] = given;
    await setPages(
      ctx,
      pages,
      self,
      next,
      args(Argument.Second),
      Boolean(args(Argument.Third)),
      args(Argument.Fourth),
    );
  });
  installProperties(ctx, pages, method);
  installScrollDelegate(pages, method);
  method("dealloc", async (self, args) => {
    const state = pages.states.get(self);
    pages.states.delete(self);
    if (state) for (const page of state.pages) await ctx.releaseFromHost(page);
    return callImplementation(inherited, self, args);
  });
}
