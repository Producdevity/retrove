import { WORD_BYTES, floatBits, floatFromBits } from "../../abi/scalars";
import { Argument, type HostMethod } from "../../objc/host";
import { MUTABLE_ATTRIBUTED } from "../text/attributed-string";
import { objectResult, structureMethod, type UIKitHost } from "../host";
import { LINE_FRAGMENT_PADDING } from "./constants";

export const CONTAINER = "NSTextContainer";
export const MANAGER = "NSLayoutManager";
export const STORAGE = "NSTextStorage";
const OBJECT = "NSObject";
/** CGFLOAT_MAX on 32-bit iOS, where CGFloat is a float. */
export const FLOAT_MAX = 3.4028234663852886e38;

export interface ContainerState {
  size: [number, number];
  padding: number;
  tracksWidth: boolean;
  tracksHeight: boolean;
  lines: number;
  mode: number;
  exclusions: number;
  /** Not retained. */
  manager: number;
}
export interface ManagerState {
  /** Not retained. */
  storage: number;
  containers: number[];
  delegate: number;
}

/** What a text view tells its text system. */
/** NSTextContainer, NSLayoutManager and NSTextStorage as the state they hold and the links between them. */
export class TextKit {
  private readonly containers = new Map<number, ContainerState>();
  private readonly managers = new Map<number, ManagerState>();
  private readonly storageManagers = new Map<number, number[]>();
  constructor(
    private readonly host: UIKitHost,
    private readonly superDealloc: (self: number) => unknown,
  ) {
    for (const [name, parent] of [
      [CONTAINER, OBJECT],
      [MANAGER, OBJECT],
      [STORAGE, MUTABLE_ATTRIBUTED],
    ] as const)
      host.hostClass(name, parent);
    this.installContainers();
    this.installManagers();
    this.installStorage();
  }

  container(self: number): ContainerState {
    let state = this.containers.get(self);
    if (!state)
      this.containers.set(
        self,
        (state = {
          size: [0, FLOAT_MAX],
          padding: LINE_FRAGMENT_PADDING,
          tracksWidth: false,
          tracksHeight: false,
          lines: 0,
          mode: 0,
          exclusions: 0,
          manager: 0,
        }),
      );
    return state;
  }

  manager(self: number): ManagerState {
    let state = this.managers.get(self);
    if (!state) this.managers.set(self, (state = { storage: 0, containers: [], delegate: 0 }));
    return state;
  }

  private async array(items: readonly number[]): Promise<number> {
    const { host } = this;
    const list = objectResult(await host.send(host.hostClass("NSMutableArray", OBJECT), "array"));
    for (const item of items) await host.send(list, "addObject:", [item]);
    return list;
  }

  private installContainers(): void {
    const { host } = this;
    const method = (selector: string, body: HostMethod) =>
      host.method(CONTAINER, false, selector, body);
    method("initWithSize:", (self, args) => {
      this.container(self).size = [
        floatFromBits(args(Argument.First)),
        floatFromBits(args(Argument.Second)),
      ];
      return self;
    });
    method("init", (self) => {
      this.container(self);
      return self;
    });
    host.structure(
      CONTAINER,
      false,
      "size",
      structureMethod((self, _args, destination) =>
        this.container(self).size.forEach((value, index) =>
          host.write(destination + index * WORD_BYTES, floatBits(value)),
        ),
      ),
    );
    method("setSize:", (self, args) => {
      this.container(self).size = [floatFromBits(args(0)), floatFromBits(args(1))];
    });
    method("lineFragmentPadding", (self) => floatBits(this.container(self).padding));
    method("setLineFragmentPadding:", (self, args) => {
      this.container(self).padding = floatFromBits(args(Argument.First));
    });
    for (const [getter, setter, key] of [
      ["widthTracksTextView", "setWidthTracksTextView:", "tracksWidth"],
      ["heightTracksTextView", "setHeightTracksTextView:", "tracksHeight"],
    ] as const) {
      method(getter, (self) => Number(this.container(self)[key]));
      method(setter, (self, args) => {
        this.container(self)[key] = Boolean(args(Argument.First));
      });
    }
    for (const [getter, setter, key] of [
      ["maximumNumberOfLines", "setMaximumNumberOfLines:", "lines"],
      ["lineBreakMode", "setLineBreakMode:", "mode"],
    ] as const) {
      method(getter, (self) => this.container(self)[key]);
      method(setter, (self, args) => {
        this.container(self)[key] = args(Argument.First);
      });
    }
    method("exclusionPaths", async (self) => this.container(self).exclusions || this.array([]));
    method("setExclusionPaths:", async (self, args) => {
      const state = this.container(self);
      const value = args(Argument.First);
      const copied = value ? objectResult(await host.send(value, "copy")) : 0;
      const previous = state.exclusions;
      state.exclusions = copied;
      if (previous) await host.release(previous);
    });
    method("layoutManager", (self) => this.container(self).manager);
    method("replaceLayoutManager:", async (self, args) => {
      const state = this.container(self);
      const next = args(Argument.First);
      if (state.manager) await this.detach(state.manager, self);
      if (next) this.attach(next, self);
    });
    method("dealloc", async (self) => {
      const state = this.containers.get(self);
      this.containers.delete(self);
      if (state?.exclusions) await host.release(state.exclusions);
      host.destroy(self);
    });
  }

  attach(manager: number, container: number, index?: number): void {
    const state = this.manager(manager);
    if (state.containers.includes(container)) return;
    state.containers.splice(index ?? state.containers.length, 0, this.host.retain(container));
    this.container(container).manager = manager;
  }

  private async detach(manager: number, container: number): Promise<void> {
    const state = this.manager(manager);
    const index = state.containers.indexOf(container);
    if (index < 0) return;
    state.containers.splice(index, 1);
    this.container(container).manager = 0;
    await this.host.release(container);
  }

  private installManagers(): void {
    const { host } = this;
    const method = (selector: string, body: HostMethod) =>
      host.method(MANAGER, false, selector, body);
    method("init", (self) => {
      this.manager(self);
      return self;
    });
    method("textStorage", (self) => this.manager(self).storage);
    method("setTextStorage:", (self, args) => {
      this.manager(self).storage = args(Argument.First);
    });
    method("delegate", (self) => this.manager(self).delegate);
    method("setDelegate:", (self, args) => {
      this.manager(self).delegate = args(Argument.First);
    });
    method("textContainers", (self) => this.array(this.manager(self).containers));
    method("addTextContainer:", (self, args) => {
      this.attach(self, args(Argument.First));
    });
    method("insertTextContainer:atIndex:", (self, args) => {
      this.attach(self, args(Argument.First), args(Argument.Second));
    });
    method("removeTextContainerAtIndex:", async (self, args) => {
      const container = this.manager(self).containers[args(Argument.First)];
      if (container) await this.detach(self, container);
    });
    method("dealloc", async (self) => {
      const state = this.managers.get(self);
      this.managers.delete(self);
      for (const container of state?.containers ?? []) {
        this.container(container).manager = 0;
        await host.release(container);
      }
      host.destroy(self);
    });
  }

  private installStorage(): void {
    const { host } = this;
    const method = (selector: string, body: HostMethod) =>
      host.method(STORAGE, false, selector, body);
    method("layoutManagers", (self) => this.array(this.storageManagers.get(self) ?? []));
    method("addLayoutManager:", (self, args) => {
      const manager = args(Argument.First);
      const list = this.storageManagers.get(self) ?? [];
      if (list.includes(manager)) return;
      this.storageManagers.set(self, [...list, host.retain(manager)]);
      this.manager(manager).storage = self;
    });
    method("removeLayoutManager:", async (self, args) => {
      const manager = args(Argument.First);
      const list = this.storageManagers.get(self) ?? [];
      if (!list.includes(manager)) return;
      this.storageManagers.set(
        self,
        list.filter((item) => item !== manager),
      );
      this.manager(manager).storage = 0;
      await host.release(manager);
    });
    method("dealloc", async (self) => {
      const list = this.storageManagers.get(self) ?? [];
      this.storageManagers.delete(self);
      for (const manager of list) {
        this.manager(manager).storage = 0;
        await host.release(manager);
      }
      await this.superDealloc(self);
    });
  }

  async create(className: string, selector: string, args: number[] = []): Promise<number> {
    const { host } = this;
    return objectResult(
      await host.send(host.alloc(host.hostClass(className, OBJECT)), selector, args),
    );
  }
}
