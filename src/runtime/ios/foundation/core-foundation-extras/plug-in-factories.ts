import { uuidText } from "../core-foundation/uuid";
import type { ExtrasHost } from "./extras-host";

interface Factory {
  /** The CFUUID the factory was first registered with. */
  readonly uuid: number;
  /** The plug-in the factory is from, or 0 for one the app registered by address. */
  readonly plugIn: number;
  readonly entry: () => Promise<number>;
  readonly types: Set<string>;
  instances: number;
}

/** The factories of this process by UUID, and the types each one makes. */
export class PlugInFactories {
  readonly #factories = new Map<string, Factory>();
  /** Types that were registered before their factory. */
  readonly #types = new Map<string, Set<string>>();
  constructor(private readonly host: ExtrasHost) {}

  /** The UUID a text stands for as a CFUUID, or 0. */
  async uuid(text: number): Promise<number> {
    const create = this.host.functions["_CFUUIDCreateFromString"];
    return Number((await create?.((index) => [0, text][index] ?? 0)) ?? 0);
  }
  #key(uuid: number): string {
    return uuid ? uuidText(this.host.cf, uuid) : "";
  }
  register(uuid: number, plugIn: number, entry: () => Promise<number>): boolean {
    const key = this.#key(uuid);
    if (!key || this.#factories.has(key)) return false;
    const types = this.#types.get(key) ?? new Set<string>();
    this.#types.set(key, types);
    this.host.cf.retain(uuid);
    this.#factories.set(key, { uuid, plugIn, entry, types, instances: 0 });
    return true;
  }
  async unregister(uuid: number): Promise<boolean> {
    const key = this.#key(uuid),
      factory = this.#factories.get(key);
    if (!factory) return false;
    this.#factories.delete(key);
    this.#types.delete(key);
    await this.host.cf.release(factory.uuid);
    return true;
  }
  addType(uuid: number, type: number): boolean {
    const [key, name] = [this.#key(uuid), this.#key(type)];
    if (!key || !name) return false;
    const types = this.#types.get(key) ?? new Set<string>();
    this.#types.set(key, types.add(name));
    return true;
  }
  removeType(uuid: number, type: number): boolean {
    return this.#types.get(this.#key(uuid))?.delete(this.#key(type)) ?? false;
  }
  /** A retained array of the UUIDs of the factories that make a type. */
  find(type: number, plugIn?: number): number {
    const name = this.#key(type);
    const found = [...this.#factories.values()].filter(
      (factory) => factory.types.has(name) && (plugIn === undefined || factory.plugIn === plugIn),
    );
    return this.host.cf.array(found.map(({ uuid }) => uuid));
  }
  /** What the factory's function makes, or 0 without a factory for the type. */
  async create(allocator: number, uuid: number, type: number): Promise<number> {
    const factory = this.#factories.get(this.#key(uuid));
    if (!factory?.types.has(this.#key(type))) return 0;
    const entry = await factory.entry();
    return entry ? this.host.cf.callGuest(entry, [allocator, type]) : 0;
  }
  count(uuid: number, change: number): void {
    const factory = this.#factories.get(this.#key(uuid));
    if (factory) factory.instances = Math.max(0, factory.instances + change);
  }
}
