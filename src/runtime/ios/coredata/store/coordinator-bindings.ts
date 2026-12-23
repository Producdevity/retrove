import { CdClass, ErrorCode, Key, Notice, ROOT_CLASS, StoreType } from "../constants";
import { CoreDataError, reporting } from "../errors";
import { invalid, type CdHost } from "../host";
import { Argument, type HostResult } from "../../objc/host";
import { callImplementation } from "../../objc/registrars";
import { withKeepAlive } from "../keep-alive";
import type { CoordinatorState, StoreObjects } from "./coordinator";
import { metadataDictionary, metadataFrom } from "./metadata";
import type { Stores } from "./opening";
import { ModelMismatch } from "./opening";
import { storeOptions, type StoreOptions } from "./options";
import { pathOf } from "./store-bindings";
import { change } from "./changes";
import type { StoreState } from "./state";

const { Coordinator } = CdClass;
const LOCK_CLASS = "NSRecursiveLock";

export interface MigrationRequest {
  readonly mismatch: ModelMismatch;
  readonly type: string;
  readonly path: string;
  readonly coordinator: CoordinatorState;
  readonly configuration: string | undefined;
  readonly options: StoreOptions;
}
/** Rewrites a store for the coordinator's model. */
export type Migrate = (request: MigrationRequest) => Promise<void>;

/** Holds an object's NSRecursiveLock, made on first use. */
export function installLocking(
  host: CdHost,
  className: string,
  of: (self: number) => { lock: number },
): void {
  for (const selector of ["lock", "unlock", "tryLock"])
    host.method(className, false, selector, async (self, args): Promise<HostResult> => {
      const state = of(self);
      if (!state.lock) state.lock = await host.object(host.alloc(LOCK_CLASS), "init");
      const lock = host.lookup(host.classOf(state.lock), selector);
      return callImplementation(lock, state.lock, args);
    });
}
/** NSPersistentStoreCoordinator. */
export function installCoordinators(objects: StoreObjects, stores: Stores, migrate: Migrate): void {
  const { host, coordinators, models } = objects;
  host.core.registry.hostClass(Coordinator, ROOT_CLASS);
  host.method(Coordinator, false, "initWithManagedObjectModel:", (self, args) => {
    const pointer = args(Argument.First);
    if (!pointer) throw invalid("Cannot create an NSPersistentStoreCoordinator with a nil model");
    const model = models.models.of(pointer);
    model.frozen = true;
    host.retain(pointer);
    coordinators.set(self, { pointer: self, model, stores: [], lock: 0 });
    return self;
  });
  host.method(Coordinator, false, "managedObjectModel", (self) =>
    models.model(coordinators.of(self).model),
  );
  installLocking(host, Coordinator, (self) => coordinators.of(self));
  installAdding(objects, stores, migrate);
  installRemoval(objects, stores);
  installLookup(objects);
  installStoreTypes(host);
  host.method(Coordinator, false, "dealloc", async (self) => {
    const state = coordinators.find(self);
    coordinators.delete(self);
    if (state) {
      for (const store of state.stores) await detach(host, store);
      if (state.lock) await host.release(state.lock);
      await host.release(models.model(state.model));
    }
    host.core.ownership.destroy(self);
  });
}
async function detach(host: CdHost, store: StoreState): Promise<void> {
  const { pointer } = store;
  store.coordinator = 0;
  store.close();
  if (pointer) await host.release(pointer);
}
async function announce(
  host: CdHost,
  coordinator: number,
  key: string,
  store: StoreState,
): Promise<void> {
  const info = host.dictionary([[key, host.array([store.pointer])]]);
  await host.post(Notice.StoresDidChange, coordinator, info);
}
interface Addition {
  readonly type: string;
  readonly configuration: string | undefined;
  readonly url: number;
  readonly options: number;
}
function installAdding(objects: StoreObjects, stores: Stores, migrate: Migrate): void {
  const { host, coordinators } = objects;
  const open = async (coordinator: CoordinatorState, addition: Addition): Promise<StoreState> => {
    const { type, configuration, url } = addition;
    const options = await storeOptions(host, addition.options);
    const path = type === StoreType.InMemory ? undefined : await pathOf(objects, url);
    if (path !== undefined && coordinator.stores.some((store) => store.settings.path === path))
      throw new CoreDataError(ErrorCode.Open, "Can't add the same store twice");
    if (configuration !== undefined && !coordinator.model.configurations.has(configuration))
      throw invalid(`Unsupported configuration ${configuration}`);
    const request = { ...{ type, configuration, path, model: coordinator.model }, ...options };
    try {
      return await stores.open(request);
    } catch (failure) {
      if (!(failure instanceof ModelMismatch)) throw failure;
      if (!options.migrates || path === undefined)
        throw new CoreDataError(failure.code, failure.reason, [
          ["metadata", metadataDictionary(host, failure.metadata)],
        ]);
      await migrate({ mismatch: failure, type, path, coordinator, configuration, options });
      return stores.open(request);
    }
  };
  const add = async (self: number, addition: Addition): Promise<number> => {
    const coordinator = coordinators.of(self),
      store = await open(coordinator, addition);
    store.pointer = host.alloc(CdClass.Store);
    store.url = addition.url ? host.retain(addition.url) : 0;
    store.options = addition.options ? host.retain(addition.options) : 0;
    store.coordinator = self;
    objects.stores.set(store.pointer, store);
    coordinator.stores.push(store);
    await announce(host, self, Key.AddedStores, store);
    return store.pointer;
  };
  host.method(
    Coordinator,
    false,
    "addPersistentStoreWithType:configuration:URL:options:error:",
    (self, args) => {
      const addition = {
        type: host.text(args(Argument.First)),
        configuration: host.textOrNil(args(Argument.Second)),
        url: args(Argument.Third),
        options: args(Argument.Fourth),
      };
      return withKeepAlive(host, [self], () =>
        reporting(host, args(Argument.Fifth), () => add(self, addition)),
      );
    },
  );
  host.method(
    Coordinator,
    false,
    "migratePersistentStore:toURL:options:withType:error:",
    (self, args) => {
      const source = objects.stores.of(args(Argument.First)),
        [url, options, type] = [args(Argument.Second), args(Argument.Third), args(Argument.Fourth)];
      const { configuration } = source.settings;
      return reporting(host, args(Argument.Fifth), async () => {
        const addition = { type: host.text(type), configuration, url, options };
        if (addition.type !== StoreType.InMemory)
          await stores.files.replace(await pathOf(objects, url), source.file.database.image());
        else throw invalid("A store cannot move into memory");
        const added = await add(self, addition),
          store = objects.stores.of(added),
          { metadata } = store;
        store.metadata = {
          ...metadata,
          values: { ...metadata.values, [Key.StoreType]: addition.type },
        };
        await change([store.file], () => store.writeMetadata());
        store.metadataStored();
        await remove(objects, self, source);
        return added;
      });
    },
  );
}
async function remove(objects: StoreObjects, self: number, store: StoreState): Promise<void> {
  const { host, coordinators } = objects,
    { stores } = coordinators.of(self);
  if (!stores.includes(store)) throw invalid("The store does not belong to the coordinator");
  await host.post(Notice.WillRemoveStore, store.pointer);
  // An observer, or another thread while one waits, may have removed stores.
  const index = stores.indexOf(store);
  if (index < 0) return;
  stores.splice(index, 1);
  await announce(host, self, Key.RemovedStores, store);
  await detach(host, store);
}
function installRemoval(objects: StoreObjects, stores: Stores): void {
  const { host } = objects;
  host.method(Coordinator, false, "removePersistentStore:error:", (self, args) => {
    const store = objects.stores.of(args(Argument.First));
    return reporting(host, args(Argument.Second), async () => {
      await remove(objects, self, store);
      return 1;
    });
  });
  host.method(
    Coordinator,
    true,
    "removeUbiquitousContentAndPersistentStoreAtURL:options:error:",
    (_, args) => {
      const url = args(Argument.First);
      return reporting(host, args(Argument.Third), async () => {
        await stores.files.remove(await pathOf(objects, url));
        return 1;
      });
    },
  );
}
function installLookup(objects: StoreObjects): void {
  const { host, coordinators } = objects;
  host.method(Coordinator, false, "persistentStores", (self) =>
    host.array(coordinators.of(self).stores.map((store) => store.pointer)),
  );
  host.method(Coordinator, false, "persistentStoreForURL:", async (self, args) => {
    const absolute = async (url: number) =>
      url ? host.text(await host.object(url, "absoluteString")) : undefined;
    const wanted = await absolute(args(Argument.First));
    for (const store of coordinators.of(self).stores)
      if (wanted !== undefined && (await absolute(store.url)) === wanted) return store.pointer;
    return 0;
  });
  host.method(
    Coordinator,
    false,
    "URLForPersistentStore:",
    (_, args) => objects.stores.of(args(Argument.First)).url,
  );
  host.method(Coordinator, false, "setURL:forPersistentStore:", async (_, args) => {
    await host.send(args(Argument.Second), "setURL:", [args(Argument.First)]);
    return 1;
  });
  host.method(Coordinator, false, "metadataForPersistentStore:", (_, args) =>
    metadataDictionary(host, objects.stores.of(args(Argument.First)).metadata),
  );
  host.method(Coordinator, false, "setMetadata:forPersistentStore:", (_, args) => {
    const store = objects.stores.of(args(Argument.Second));
    store.metadata = metadataFrom(host, args(Argument.First), store.metadata);
  });
  const named = (self: number, uri: string): number => {
    const id = objects.fromUri(coordinators.of(self), uri);
    return id ? objects.id(id) : 0;
  };
  host.method(Coordinator, false, "managedObjectIDForURIRepresentation:", async (self, args) => {
    const url = args(Argument.First);
    if (!url) throw invalid("A managed object URI must not be nil");
    return named(self, host.text(await host.object(url, "absoluteString")));
  });
  host.method(Coordinator, false, "managedObjectIDFromUTF8String:length:", (self, args) => {
    const bytes = host.core.memory.bytes(args(Argument.First), args(Argument.Second));
    return named(self, new TextDecoder().decode(bytes));
  });
}
function installStoreTypes(host: CdHost): void {
  host.method(Coordinator, true, "registeredStoreTypes", () =>
    host.dictionary(
      Object.values(StoreType).map((type) => [type, host.classNamed(CdClass.Store)] as const),
    ),
  );
}
