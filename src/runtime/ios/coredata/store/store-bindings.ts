import { CdClass, ROOT_CLASS } from "../constants";
import { reporting } from "../errors";
import { invalid } from "../host";
import { Argument } from "../../objc/host";
import { replaceHeld } from "../model/copies";
import { Accessors } from "../accessors";
import type { StoreObjects } from "./coordinator";
import { metadataDictionary, metadataFrom } from "./metadata";
import type { Stores } from "./opening";
import type { StoreState } from "./state";

/** NSPersistentStore, for the stores a coordinator makes. */
export function installStores(objects: StoreObjects, stores: Stores): void {
  const { host } = objects,
    { Store } = CdClass;
  host.core.registry.hostClass(Store, ROOT_CLASS);
  const own = new Accessors<StoreState>(host, Store, (self) => objects.stores.of(self));
  own.word("type", (state) => host.string(state.settings.type));
  own.word("configurationName", (state) =>
    host.string(state.settings.configuration ?? "PF_DEFAULT_CONFIGURATION_NAME"),
  );
  own.word("options", (state) => state.options);
  own.word("persistentStoreCoordinator", (state) => state.coordinator);
  own.held("URL", "url", (state) => state);
  own.flag(
    "readOnly",
    (state) => state.readOnly,
    (state, value) => {
      state.readOnly = value;
    },
  );
  own.word("identifier", (state) => host.string(state.uuid));
  host.method(Store, false, "setIdentifier:", (self, args) => {
    const state = objects.stores.of(self);
    state.setMetadata({ ...state.metadata, uuid: host.text(args(Argument.First)) });
  });
  own.word("metadata", (state) => metadataDictionary(host, state.metadata));
  host.method(Store, false, "setMetadata:", (self, args) => {
    const state = objects.stores.of(self);
    state.setMetadata(metadataFrom(host, args(Argument.First), state.metadata));
  });
  for (const selector of [
    "didAddToPersistentStoreCoordinator:",
    "willRemoveFromPersistentStoreCoordinator:",
  ])
    host.method(Store, false, selector, () => undefined);
  host.method(Store, true, "migrationManagerClass", () =>
    host.classNamed(CdClass.MigrationManager),
  );
  installFileMetadata(objects, stores);
  host.method(Store, false, "dealloc", async (self) => {
    const state = objects.stores.find(self);
    objects.stores.delete(self);
    if (state) {
      await replaceHeld(host, state, "url", 0);
      await replaceHeld(host, state, "options", 0);
    }
    host.core.ownership.destroy(self);
  });
}
/** Reading and changing the metadata of a file without a coordinator. */
function installFileMetadata(objects: StoreObjects, stores: Stores): void {
  const { host } = objects;
  const { Store, Coordinator } = CdClass;
  const read = (url: number, error: number) =>
    reporting(host, error, async () =>
      metadataDictionary(host, await stores.metadataAt(await pathOf(objects, url))),
    );
  const write = (metadata: number, url: number, error: number) =>
    reporting(host, error, async () => {
      const path = await pathOf(objects, url);
      await stores.setMetadataAt(path, metadataFrom(host, metadata, await stores.metadataAt(path)));
      return 1;
    });
  host.method(Store, true, "metadataForPersistentStoreWithURL:error:", (_, args) =>
    read(args(Argument.First), args(Argument.Second)),
  );
  host.method(Store, true, "setMetadata:forPersistentStoreWithURL:error:", (_, args) =>
    write(args(Argument.First), args(Argument.Second), args(Argument.Third)),
  );
  host.method(Coordinator, true, "metadataForPersistentStoreOfType:URL:error:", (_, args) =>
    read(args(Argument.Second), args(Argument.Third)),
  );
  host.method(Coordinator, true, "metadataForPersistentStoreOfType:URL:options:error:", (_, args) =>
    read(args(Argument.Second), args(Argument.Fourth)),
  );
  host.method(Coordinator, true, "setMetadata:forPersistentStoreOfType:URL:error:", (_, args) =>
    write(args(Argument.First), args(Argument.Third), args(Argument.Fourth)),
  );
  host.method(
    Coordinator,
    true,
    "setMetadata:forPersistentStoreOfType:URL:options:error:",
    (_, args) => write(args(Argument.First), args(Argument.Third), args(Argument.Fifth)),
  );
}
/** The file path of a store URL. */
export async function pathOf(objects: StoreObjects, url: number): Promise<string> {
  const { host } = objects;
  if (!url || !(await host.truth(url, "isFileURL")))
    throw invalid("A persistent store needs a file URL");
  return host.text(await host.object(url, "path"));
}
