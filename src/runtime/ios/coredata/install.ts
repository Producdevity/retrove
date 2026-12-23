import type { ObjcCore } from "../objc/core";
import type { FoundationFrameworks } from "../objc/foundation-frameworks";
import { systemServices } from "../objc/system-services";
import type { ServiceHost } from "../services/host";
import { installObjectGraph } from "./graph";
import { installRequests } from "./fetch/request-bindings";
import { coreDataHost } from "./host";
import { installMigration } from "./migration/migration-bindings";
import { Migrator } from "./migration/migrator";
import { installEntities } from "./model/entity-bindings";
import { ModelFiles } from "./model/loading";
import { installModels } from "./model/model-bindings";
import { ModelObjects } from "./model/objects";
import { installProperties } from "./model/property-bindings";
import { StoreObjects } from "./store/coordinator";
import { installCoordinators } from "./store/coordinator-bindings";
import { OpenFiles } from "./store/file";
import { storeFiles } from "./store/files";
import { installIds } from "./store/id-bindings";
import { Stores } from "./store/opening";
import { installStores } from "./store/store-bindings";
import { dataSymbols } from "./symbols";

export interface CoreData {
  /** The address of a data symbol the framework exports. */
  readonly resolveData: (name: string) => number | undefined;
}
/** Registers the Core Data classes; loaded only for apps that link the framework. */
export function installCoreData(
  core: ObjcCore,
  service: ServiceHost,
  frameworks: FoundationFrameworks,
): CoreData {
  const host = coreDataHost(core, service, frameworks);
  const models = new ModelObjects(host);
  installModels(
    models,
    new ModelFiles(models, (path) => frameworks.files.contents(host.string(path))),
  );
  installEntities(models);
  installProperties(models);
  installRequests(models);
  const { heap } = core.guest;
  const databases = () => {
    const { databases: shared } = core.options;
    if (!shared) throw new Error("Core Data needs the app's database files");
    return shared;
  };
  const objects = new StoreObjects(host, models),
    files = storeFiles(heap, systemServices(core.options)),
    stores = new Stores(host, new OpenFiles(databases, files));
  installIds(objects);
  const migrator = new Migrator(objects, stores, files.readFile);
  installCoordinators(objects, stores, (request) => migrator.automatic(request));
  installStores(objects, stores);
  const { conflicts } = installObjectGraph(models, objects, files.readFile);
  installMigration(migrator);
  return { resolveData: dataSymbols(core, new Map(conflicts.symbols())) };
}
