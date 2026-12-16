import { Argument } from "../../objc/host";
import { objectResult, type Rectangle } from "../host";
import { BarItemStyle, BarSystemItem } from "../toolbar/model";
import { NavigationClass, type ControllerTree, type NavigationHost } from "./host";
import { TabItems } from "./tab-items";

const CLASS = "UITabBarController";
const BAR_CLASS = "UITabBar";
const BAR_HEIGHT = 49;
const TAPPED = "_tabBarItemClicked:";
const SHOULD_SELECT = "tabBarController:shouldSelectViewController:";
const DID_SELECT = "tabBarController:didSelectViewController:";
const NOT_FOUND = 0x7fffffff;
interface Tabs {
  controllers: number[];
  selected: number;
  bar: number;
  /** The bar's button for each controller. */
  buttons: number[];
  loaded: boolean;
  shown: number;
  delegate: number;
}

/** UITabBarController: one controller's view above a bar with a button for each of them. */
class TabBarControllers {
  readonly tabs = new Map<number, Tabs>();
  readonly #items: TabItems;
  constructor(
    private readonly host: NavigationHost,
    private readonly tree: ControllerTree,
  ) {
    this.#items = new TabItems(host);
  }
  state(self: number): Tabs {
    let value = this.tabs.get(self);
    if (!value) {
      value = {
        controllers: [],
        selected: 0,
        bar: 0,
        buttons: [],
        loaded: false,
        shown: 0,
        delegate: 0,
      };
      this.tabs.set(self, value);
    }
    return value;
  }
  async bar(self: number): Promise<number> {
    const tabs = this.state(self);
    if (!tabs.bar) {
      const pointer = this.host.alloc(this.host.classNamed(BAR_CLASS));
      tabs.bar = objectResult(await this.host.send(pointer, "init"));
    }
    return tabs.bar;
  }
  async #button(selector: string, args: number[]): Promise<number> {
    const { host } = this;
    const pointer = host.alloc(host.classNamed(NavigationClass.BarItem));
    return host.autorelease(objectResult(await host.send(pointer, selector, args)));
  }
  async #renderBar(self: number): Promise<void> {
    const { host } = this,
      tabs = this.state(self),
      values: number[] = [];
    tabs.buttons = [];
    for (const [index, controller] of tabs.controllers.entries()) {
      const button = await this.#button("initWithTitle:style:target:action:", [
        await this.#items.title(controller),
        index === tabs.selected ? BarItemStyle.Done : BarItemStyle.Plain,
        self,
        host.selector(TAPPED),
      ]);
      const space = await this.#button("initWithBarButtonSystemItem:target:action:", [
        BarSystemItem.FlexibleSpace,
        0,
        0,
      ]);
      tabs.buttons.push(button);
      values.push(space, button);
    }
    const last = await this.#button("initWithBarButtonSystemItem:target:action:", [
      BarSystemItem.FlexibleSpace,
      0,
      0,
    ]);
    await host.bars.setItems(await this.bar(self), host.array([...values, last]));
  }
  async #show(self: number): Promise<void> {
    const { host } = this,
      tabs = this.state(self);
    await this.#renderBar(self);
    const next = tabs.controllers[tabs.selected] ?? 0;
    if (!tabs.loaded || tabs.shown === next) return;
    const previous = tabs.shown;
    tabs.shown = next;
    if (previous) {
      await host.send(previous, "viewWillDisappear:", [0], true);
      await host.send(objectResult(await host.send(previous, "view")), "removeFromSuperview");
      await host.send(previous, "viewDidDisappear:", [0], true);
    }
    if (!next) return;
    const container = objectResult(await host.send(self, "view")),
      [, , width, height] = host.view(container).bounds,
      content: Rectangle = [0, 0, width, Math.max(0, height - BAR_HEIGHT)],
      view = objectResult(await host.send(next, "view"));
    host.setFrame(view, content);
    await host.send(next, "viewWillAppear:", [0], true);
    await host.send(container, "addSubview:", [view]);
    await host.send(container, "bringSubviewToFront:", [tabs.bar]);
    await host.send(next, "viewDidAppear:", [0], true);
  }
  async select(self: number, index: number): Promise<void> {
    const tabs = this.state(self);
    if (index < 0 || index >= tabs.controllers.length) return;
    tabs.selected = index;
    await this.#show(self);
  }
  async tapped(self: number, button: number): Promise<void> {
    const { host } = this,
      tabs = this.state(self),
      index = tabs.buttons.indexOf(button),
      controller = tabs.controllers[index];
    if (!controller) return;
    const { delegate } = tabs;
    if (
      delegate &&
      (await host.send(delegate, "respondsToSelector:", [host.selector(SHOULD_SELECT)])) &&
      !(await host.send(delegate, SHOULD_SELECT, [self, controller]))
    )
      return;
    await this.select(self, index);
    if (delegate) await host.send(delegate, DID_SELECT, [self, controller], true);
  }
  async setControllers(self: number, controllers: readonly number[]): Promise<void> {
    const tabs = this.state(self),
      previous = tabs.controllers,
      selected = previous[tabs.selected];
    tabs.controllers = controllers.map((controller) => {
      this.tree.containers.set(controller, self);
      return this.host.retain(controller);
    });
    tabs.selected = Math.max(0, selected ? tabs.controllers.indexOf(selected) : 0);
    await this.#show(self);
    await this.#forget(tabs, previous);
  }
  async #forget(tabs: Tabs, controllers: readonly number[]): Promise<void> {
    for (const controller of controllers) {
      if (!tabs.controllers.includes(controller)) this.tree.containers.delete(controller);
      await this.host.release(controller);
    }
  }
  async load(self: number): Promise<void> {
    const { host } = this,
      window = host.keyWindow(),
      bounds: Rectangle = window ? [...host.view(window).bounds] : [0, 0, 0, 0],
      container = objectResult(
        await host.send(host.alloc(host.classNamed(NavigationClass.View)), "init"),
      ),
      [, , width, height] = bounds,
      bar = await this.bar(self);
    host.setFrame(container, bounds);
    host.setFrame(bar, [0, height - BAR_HEIGHT, width, BAR_HEIGHT]);
    await host.send(self, "setView:", [host.autorelease(container)]);
    await host.send(container, "addSubview:", [bar]);
    this.state(self).loaded = true;
    await this.#show(self);
  }
  async dispose(self: number): Promise<void> {
    const tabs = this.tabs.get(self);
    this.tabs.delete(self);
    if (!tabs) return;
    const { controllers } = tabs;
    tabs.controllers = [];
    await this.#forget(tabs, controllers);
    if (tabs.bar) await this.host.release(tabs.bar);
  }
}

export function installTabBars(
  host: NavigationHost,
  tree: ControllerTree,
  deallocController: (self: number) => Promise<void>,
): void {
  host.hostClass(BAR_CLASS, NavigationClass.View);
  host.bars.adopt(BAR_CLASS);
  host.hostClass(CLASS, NavigationClass.Controller);
  const controllers = new TabBarControllers(host, tree);
  const state = (self: number) => controllers.state(self);
  host.method(CLASS, false, "tabBar", (self) => controllers.bar(self));
  host.method(CLASS, false, "viewControllers", (self) => host.array(state(self).controllers));
  for (const selector of ["setViewControllers:", "setViewControllers:animated:"])
    host.method(CLASS, false, selector, (self, args) =>
      controllers.setControllers(self, host.elements(args(Argument.First))),
    );
  host.method(CLASS, false, "selectedIndex", (self) =>
    state(self).controllers.length ? state(self).selected : NOT_FOUND,
  );
  host.method(CLASS, false, "setSelectedIndex:", (self, args) =>
    controllers.select(self, args(Argument.First)),
  );
  host.method(
    CLASS,
    false,
    "selectedViewController",
    (self) => state(self).controllers[state(self).selected] ?? 0,
  );
  host.method(CLASS, false, "setSelectedViewController:", (self, args) =>
    controllers.select(self, state(self).controllers.indexOf(args(Argument.First))),
  );
  host.method(CLASS, false, "delegate", (self) => state(self).delegate);
  host.method(CLASS, false, "setDelegate:", (self, args) => {
    state(self).delegate = args(Argument.First);
  });
  host.method(CLASS, false, TAPPED, (self, args) => controllers.tapped(self, args(Argument.First)));
  host.method(CLASS, false, "loadView", (self) => controllers.load(self));
  host.method(CLASS, false, "dealloc", async (self) => {
    await controllers.dispose(self);
    await deallocController(self);
  });
  host.method(NavigationClass.Controller, false, "tabBarController", (self) => {
    for (let parent = tree.parent(self); parent; parent = tree.parent(parent))
      if (controllers.tabs.has(parent)) return parent;
    return 0;
  });
}
