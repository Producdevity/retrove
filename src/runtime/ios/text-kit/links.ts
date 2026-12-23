import { Argument } from "../objc/host";
import { Class, type TextKitHost } from "./host";

/** Who holds whom: a storage its layout managers, a layout manager its containers. */
export class Links {
  readonly #managers = new Map<number, number[]>();
  readonly #storages = new Map<number, number>();
  readonly #containers = new Map<number, number[]>();
  readonly #owners = new Map<number, number>();
  constructor(private readonly host: TextKitHost) {}

  managersOf(storage: number): readonly number[] {
    return this.#managers.get(storage) ?? [];
  }
  storageOf(manager: number): number {
    return this.#storages.get(manager) ?? 0;
  }
  containersOf(manager: number): readonly number[] {
    return this.#containers.get(manager) ?? [];
  }
  managerOf(container: number): number {
    return this.#owners.get(container) ?? 0;
  }
  setStorage(manager: number, storage: number): void {
    if (storage) this.#storages.set(manager, storage);
    else this.#storages.delete(manager);
  }
  addManager(storage: number, manager: number): void {
    const list = this.managersOf(storage);
    if (!manager || list.includes(manager)) return;
    this.#managers.set(storage, [...list, this.host.service.retain(manager)]);
  }
  async removeManager(storage: number, manager: number): Promise<void> {
    const list = this.managersOf(storage);
    if (!list.includes(manager)) return;
    this.#managers.set(
      storage,
      list.filter((each) => each !== manager),
    );
    this.setStorage(manager, 0);
    await this.host.service.release(manager);
  }
  addContainer(manager: number, container: number, index?: number): void {
    const list = [...this.containersOf(manager)];
    if (!container || list.includes(container)) return;
    list.splice(index ?? list.length, 0, this.host.service.retain(container));
    this.#containers.set(manager, list);
    this.#owners.set(container, manager);
  }
  async removeContainer(manager: number, container: number): Promise<void> {
    const list = this.containersOf(manager);
    if (!list.includes(container)) return;
    this.#containers.set(
      manager,
      list.filter((each) => each !== container),
    );
    this.#owners.delete(container);
    await this.host.service.release(container);
  }
  /** Puts another layout manager between a container and its text. */
  async replaceManager(container: number, manager: number): Promise<void> {
    const { service } = this.host,
      previous = this.managerOf(container);
    if (previous === manager) return;
    const storage = previous && this.storageOf(previous);
    service.retain(container);
    if (previous) await this.removeContainer(previous, container);
    if (manager) await service.send(manager, "addTextContainer:", [container]);
    if (storage && manager) {
      await service.send(storage, "addLayoutManager:", [manager]);
      await service.send(storage, "removeLayoutManager:", [previous]);
    }
    await service.release(container);
  }
  async dropStorage(storage: number): Promise<void> {
    for (const manager of this.managersOf(storage)) await this.removeManager(storage, manager);
    this.#managers.delete(storage);
  }
  async dropManager(manager: number): Promise<void> {
    for (const container of this.containersOf(manager))
      await this.removeContainer(manager, container);
    this.#containers.delete(manager);
    this.#storages.delete(manager);
  }

  /** The layout managers of a storage. */
  installStorage(): void {
    const { host } = this;
    host.method(Class.Storage, "layoutManagers", (self) =>
      host.service.array(this.managersOf(self)),
    );
    host.method(Class.Storage, "addLayoutManager:", async (self, args) => {
      this.addManager(self, args(Argument.First));
      await host.service.send(args(Argument.First), "setTextStorage:", [self]);
    });
    host.method(Class.Storage, "removeLayoutManager:", (self, args) =>
      this.removeManager(self, args(Argument.First)),
    );
  }
}
