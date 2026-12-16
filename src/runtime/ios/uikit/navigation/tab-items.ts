import { Argument } from "../../objc/host";
import { installInstanceValues, type InstanceValues } from "../../objc/instance-values";
import { objectResult } from "../host";
import { NavigationClass, type NavigationHost } from "./host";

const CLASS = "UITabBarItem";
/** Titles of the UITabBarSystemItem values, in order. */
const SYSTEM_TITLES = [
  "More",
  "Favorites",
  "Featured",
  "Top Rated",
  "Recents",
  "Contacts",
  "History",
  "Bookmarks",
  "Search",
  "Downloads",
  "Most Recent",
  "Most Viewed",
] as const;

/** UITabBarItem, and the one each view controller owns. */
export class TabItems {
  readonly #items = new Map<number, number>();
  readonly #values: InstanceValues;
  constructor(private readonly host: NavigationHost) {
    host.hostClass(CLASS, "NSObject");
    const values = installInstanceValues(host, CLASS, {
      objects: ["title", "image", "badgeValue"],
      words: { tag: 0 },
      flags: { enabled: 1 },
    });
    this.#values = values;
    host.method(CLASS, false, "initWithTitle:image:tag:", async (self, args) => {
      await values.hold(self, "title", args(Argument.First));
      await values.hold(self, "image", args(Argument.Second));
      values.set(self, "tag", args(Argument.Third));
      return self;
    });
    host.method(CLASS, false, "initWithTabBarSystemItem:tag:", async (self, args) => {
      await values.hold(self, "title", host.string(SYSTEM_TITLES[args(Argument.First)] ?? ""));
      values.set(self, "tag", args(Argument.Second));
      return self;
    });
    host.method(NavigationClass.Controller, false, "tabBarItem", (self) => this.item(self));
    host.method(NavigationClass.Controller, false, "setTabBarItem:", async (self, args) => {
      const old = this.#items.get(self);
      this.#items.set(self, host.retain(args(Argument.First)));
      if (old) await host.release(old);
    });
  }
  async item(controller: number): Promise<number> {
    let item = this.#items.get(controller);
    if (!item) {
      item = this.host.alloc(this.host.classNamed(CLASS));
      this.#items.set(controller, item);
      const title = objectResult(await this.host.send(controller, "title"));
      await this.#values.hold(item, "title", title);
    }
    return item;
  }
  async title(controller: number): Promise<number> {
    return this.#values.get(await this.item(controller), "title");
  }
}
