import { bridge } from "../core-foundation/bridge";
import { Argument, type CoreFoundationFunction } from "../core-foundation/types";
import { PlugInFactories } from "./plug-in-factories";
import { plugInInstanceFunctions } from "./plug-in-instances";
import type { ExtrasHost, Functions } from "./extras-host";

const { First, Second, Third } = Argument;
const Key = {
  Factories: "CFPlugInFactories",
  Types: "CFPlugInTypes",
  Dynamic: "CFPlugInDynamicRegistration",
} as const;

/** The plug-ins, which are bundles whose Info.plist names factories. */
class PlugIns {
  /** By bundle, whether its code is only to be loaded when a factory is needed. */
  readonly #onDemand = new Map<number, boolean>();
  readonly #tools;
  constructor(
    private readonly host: ExtrasHost,
    private readonly factories: PlugInFactories,
  ) {
    this.#tools = bridge(host.cf);
  }
  #info(bundle: number, key: string): Promise<number> {
    const { cf } = this.host;
    const name = cf.autorelease(cf.makeString(key));
    return cf
      .send(bundle, "objectForInfoDictionaryKey:", [name])
      .then((value) => this.#tools.pointer(value));
  }
  /** The bundle itself when it is a plug-in, with its factories registered, or 0. */
  async of(bundle: number): Promise<number> {
    if (!bundle || this.#onDemand.has(bundle)) return bundle;
    const factories = await this.#info(bundle, Key.Factories),
      dynamic = await this.#info(bundle, Key.Dynamic);
    if (!factories && !dynamic) return 0;
    const { cf } = this.host;
    this.#onDemand.set(cf.retain(bundle), !dynamic);
    if (!factories || !cf.isKind(factories, "NSDictionary")) return bundle;
    for (const [id, name] of cf.foundation.entries(factories)) {
      const uuid = await this.factories.uuid(id);
      if (!uuid) continue;
      this.factories.register(uuid, bundle, this.entry(bundle, cf.text(name)));
      await cf.release(uuid);
    }
    await this.#registerTypes(await this.#info(bundle, Key.Types));
    return bundle;
  }
  async #registerTypes(types: number): Promise<void> {
    const { cf } = this.host;
    if (!types || !cf.isKind(types, "NSDictionary")) return;
    for (const [id, list] of cf.foundation.entries(types)) {
      const type = await this.factories.uuid(id);
      if (!type) continue;
      for (const text of cf.items(list)) {
        const factory = await this.factories.uuid(text);
        if (!factory) continue;
        this.factories.addType(factory, type);
        await cf.release(factory);
      }
      await cf.release(type);
    }
  }
  /** Finds a factory's function by its name in the code of its plug-in, when that is loaded. */
  entry(bundle: number, name: string): () => Promise<number> {
    const { cf } = this.host;
    return async () => ((await cf.send(bundle, "isLoaded")) ? cf.symbol(`_${name}`, "app") : 0);
  }
  onDemand(plugIn: number): boolean {
    return this.#onDemand.get(plugIn) ?? false;
  }
  setOnDemand(plugIn: number, value: boolean): void {
    if (this.#onDemand.has(plugIn)) this.#onDemand.set(plugIn, value);
  }
}

/** CFPlugIn: factories the app registers or its own bundle names; no other code can be loaded. */
export function plugInFunctions(host: ExtrasHost): Functions {
  const { cf } = host;
  const factories = new PlugInFactories(host),
    plugIns = new PlugIns(host, factories);
  const typed =
    (change: (factory: number, type: number) => boolean): CoreFoundationFunction =>
    (a) =>
      Number(change(a(First), a(Second)));
  return {
    ...plugInInstanceFunctions(host),
    _CFBundleGetPlugIn: (a) => plugIns.of(a(First)),
    _CFPlugInCreate: async (a) => {
      const bundle = Number((await host.functions["_CFBundleCreate"]?.(a)) ?? 0);
      if (bundle) await plugIns.of(bundle);
      return bundle;
    },
    _CFPlugInGetBundle: (a) => a(First),
    _CFPlugInIsLoadOnDemand: (a) => Number(plugIns.onDemand(a(First))),
    _CFPlugInSetLoadOnDemand: (a) => plugIns.setOnDemand(a(First), Boolean(a(Second))),
    _CFPlugInRegisterFactoryFunction: (a) => {
      const entry = a(Second);
      return Number(factories.register(a(First), 0, async () => entry));
    },
    _CFPlugInRegisterFactoryFunctionByName: (a) =>
      Number(factories.register(a(First), a(Second), plugIns.entry(a(Second), cf.text(a(Third))))),
    _CFPlugInUnregisterFactory: async (a) => Number(await factories.unregister(a(First))),
    _CFPlugInRegisterPlugInType: typed((factory, type) => factories.addType(factory, type)),
    _CFPlugInUnregisterPlugInType: typed((factory, type) => factories.removeType(factory, type)),
    _CFPlugInFindFactoriesForPlugInType: (a) => factories.find(a(First)),
    _CFPlugInFindFactoriesForPlugInTypeInPlugIn: (a) => factories.find(a(First), a(Second)),
    _CFPlugInInstanceCreate: (a) => factories.create(a(First), a(Second), a(Third)),
    _CFPlugInAddInstanceForFactory: (a) => factories.count(a(First), 1),
    _CFPlugInRemoveInstanceForFactory: (a) => factories.count(a(First), -1),
  };
}
