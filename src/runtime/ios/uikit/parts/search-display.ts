import { floatFromBits, floatBits } from "../../abi/scalars";
import { Argument, type HostMethod } from "../../objc/host";
import { installInstanceValues, setterName, type InstanceValues } from "../../objc/instance-values";
import type { ServiceHost } from "../../services/host";
import { DISPLAY_CONTROLLER_EVENTS, SET_DISPLAY_CONTROLLER } from "../search-bar/constants";

const CLASS = "UISearchDisplayController";
const Field = {
  Bar: "searchBar",
  Contents: "searchContentsController",
  Table: "resultsTable",
  Active: "active",
} as const;
const RECT_WORDS = 4;
/** UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight. */
const FLEXIBLE_SIZE = 18;

type SendStructure = (
  self: number,
  selector: string,
  args: number[],
  words: number,
) => Promise<number[]>;

/** UISearchDisplayController: shows a table of results over a controller's view while it searches. */
class SearchDisplays {
  constructor(
    private readonly host: ServiceHost,
    private readonly values: InstanceValues,
    private readonly sendStructure: SendStructure,
    /** The controllers by the view controller they search for. */
    private readonly byContents: Map<number, number>,
  ) {}
  async #send(target: number, selector: string, args: number[] = []): Promise<number> {
    const result = await this.host.send(target, selector, args);
    return typeof result === "number" ? result : 0;
  }
  /** Tells the delegate, if it listens. */
  async #tell(self: number, selector: string, args: number[] = []): Promise<number> {
    const delegate = this.values.get(self, "delegate");
    if (!delegate) return 1;
    const result = await this.host.send(delegate, selector, [self, ...args], true);
    return typeof result === "number" ? result : 1;
  }
  async table(self: number): Promise<number> {
    const { host, values } = this;
    const existing = values.get(self, Field.Table);
    if (existing) return existing;
    const table = await this.#send(host.classNamed("UITableView"), "new");
    await values.hold(self, Field.Table, table);
    await host.release(table);
    await this.#wire(self);
    await host.send(table, "setAutoresizingMask:", [FLEXIBLE_SIZE]);
    await this.#tell(self, "searchDisplayController:didLoadSearchResultsTableView:", [table]);
    return table;
  }
  async #wire(self: number): Promise<void> {
    const { host, values } = this,
      table = values.get(self, Field.Table);
    if (!table) return;
    await host.send(table, "setDataSource:", [values.get(self, "searchResultsDataSource")]);
    await host.send(table, "setDelegate:", [values.get(self, "searchResultsDelegate")]);
  }
  async #showTable(self: number): Promise<void> {
    const { host, values } = this;
    const table = await this.table(self);
    if (await host.send(table, "superview")) return;
    const container = await this.#send(values.get(self, Field.Contents), "view");
    const bar = values.get(self, Field.Bar);
    const rect = async (view: number) =>
      (await this.sendStructure(view, "bounds", [], RECT_WORDS)).map(floatFromBits);
    const [x = 0, y = 0, width = 0, height = 0] = await rect(container);
    const covered = (
      await this.sendStructure(
        bar,
        "convertRect:toView:",
        [...(await rect(bar)).map(floatBits), container],
        RECT_WORDS,
      )
    ).map(floatFromBits);
    const below = Math.max(y, (covered[1] ?? 0) + (covered[RECT_WORDS - 1] ?? 0));
    await host.send(
      table,
      "setFrame:",
      [x, below, width, Math.max(0, y + height - below)].map(floatBits),
    );
    await this.#tell(self, "searchDisplayController:willShowSearchResultsTableView:", [table]);
    await host.send(container, "addSubview:", [table]);
    await this.#tell(self, "searchDisplayController:didShowSearchResultsTableView:", [table]);
  }
  async #hideTable(self: number): Promise<void> {
    const table = this.values.get(self, Field.Table);
    if (!table || !(await this.host.send(table, "superview"))) return;
    await this.#tell(self, "searchDisplayController:willHideSearchResultsTableView:", [table]);
    await this.host.send(table, "removeFromSuperview");
    await this.#tell(self, "searchDisplayController:didHideSearchResultsTableView:", [table]);
  }
  async setActive(self: number, active: boolean): Promise<void> {
    const { host, values } = this,
      bar = values.get(self, Field.Bar);
    if (Boolean(values.get(self, Field.Active)) === active) return;
    const phase = active ? "Begin" : "End";
    await this.#tell(self, `searchDisplayControllerWill${phase}Search:`);
    values.set(self, Field.Active, Number(active));
    await host.send(bar, "setShowsCancelButton:animated:", [Number(active), 1]);
    if (active) await host.send(bar, "becomeFirstResponder");
    else {
      await this.#hideTable(self);
      await host.send(bar, "setText:", [host.string("")]);
      await host.send(bar, "resignFirstResponder");
    }
    await this.#tell(self, `searchDisplayControllerDid${phase}Search:`);
  }
  async textChanged(self: number, text: number): Promise<void> {
    if (!text || !(await this.host.send(text, "length"))) return this.#hideTable(self);
    if (!this.values.get(self, Field.Active)) await this.setActive(self, true);
    await this.#reload(self, "searchDisplayController:shouldReloadTableForSearchString:", text);
  }
  async scopeChanged(self: number, scope: number): Promise<void> {
    const selector = "searchDisplayController:shouldReloadTableForSearchScope:";
    if (this.values.get(self, Field.Active)) await this.#reload(self, selector, scope);
  }
  async #reload(self: number, question: string, value: number): Promise<void> {
    if (await this.#tell(self, question, [value]))
      await this.host.send(await this.table(self), "reloadData");
    await this.#showTable(self);
  }
  async begin(self: number, bar: number, contents: number): Promise<number> {
    const { host, values } = this;
    await values.hold(self, Field.Bar, bar);
    values.set(self, Field.Contents, contents);
    if (contents) this.byContents.set(contents, self);
    if (bar) await host.send(bar, SET_DISPLAY_CONTROLLER, [self]);
    return self;
  }
  async end(self: number): Promise<void> {
    const contents = this.values.get(self, Field.Contents);
    if (this.byContents.get(contents) === self) this.byContents.delete(contents);
    const bar = this.values.get(self, Field.Bar);
    if (bar) await this.host.send(bar, SET_DISPLAY_CONTROLLER, [0]);
  }
  wire = (self: number) => this.#wire(self);
}

export function installSearchDisplay(
  host: ServiceHost,
  sendStructure: SendStructure,
  dealloc: () => (self: number) => Promise<void>,
): void {
  host.hostClass(CLASS, "NSObject");
  const byContents = new Map<number, number>();
  const values = installInstanceValues(
    host,
    CLASS,
    {
      objects: ["searchResultsTitle"],
      words: { delegate: 0, displaysSearchBarInNavigationBar: 0 },
    },
    (self) => host.destroy(self),
  );
  const displays = new SearchDisplays(host, values, sendStructure, byContents);
  const method = (selector: string, body: HostMethod) => host.method(CLASS, false, selector, body);
  // Leaves its search bar and controller before the stored values go.
  const drop = dealloc();
  method("dealloc", async (self) => {
    await displays.end(self);
    await drop(self);
  });
  // A nib sets these two as outlets.
  method("_setSearchBar:", (self, args) =>
    displays.begin(self, args(Argument.First), values.get(self, Field.Contents)),
  );
  method("_setSearchContentsController:", (self, args) =>
    displays.begin(self, values.get(self, Field.Bar), args(Argument.First)),
  );
  method("initWithSearchBar:contentsController:", (self, args) =>
    displays.begin(self, args(Argument.First), args(Argument.Second)),
  );
  for (const name of ["searchResultsDataSource", "searchResultsDelegate"]) {
    method(name, (self) => values.get(self, name));
    method(setterName(name), (self, args) => {
      values.set(self, name, args(Argument.First));
      return displays.wire(self);
    });
  }
  method(Field.Bar, (self) => values.get(self, Field.Bar));
  method(Field.Contents, (self) => values.get(self, Field.Contents));
  method("searchResultsTableView", (self) => displays.table(self));
  method("navigationItem", (self) =>
    values.get(self, "displaysSearchBarInNavigationBar")
      ? host.send(values.get(self, Field.Contents), "navigationItem")
      : 0,
  );
  method("isActive", (self) => values.get(self, Field.Active));
  for (const selector of ["setActive:", "setActive:animated:"])
    method(selector, (self, args) => displays.setActive(self, Boolean(args(Argument.First))));
  method(DISPLAY_CONTROLLER_EVENTS.Began, (self) => displays.setActive(self, true));
  method(DISPLAY_CONTROLLER_EVENTS.Cancelled, (self) => displays.setActive(self, false));
  method(DISPLAY_CONTROLLER_EVENTS.Text, (self, args) =>
    displays.textChanged(self, args(Argument.First)),
  );
  method(DISPLAY_CONTROLLER_EVENTS.Scope, (self, args) =>
    displays.scopeChanged(self, args(Argument.First)),
  );
  host.method(
    "UIViewController",
    false,
    "searchDisplayController",
    (self) => byContents.get(self) ?? 0,
  );
}
