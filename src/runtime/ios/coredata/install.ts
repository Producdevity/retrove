import type { ObjcCore } from "../objc/core";
import type { FoundationFrameworks } from "../objc/foundation-frameworks";
import type { ServiceHost } from "../services/host";
import { installRequests } from "./fetch/request-bindings";
import { coreDataHost } from "./host";
import { installEntities } from "./model/entity-bindings";
import { ModelFiles } from "./model/loading";
import { installModels } from "./model/model-bindings";
import { ModelObjects } from "./model/objects";
import { installProperties } from "./model/property-bindings";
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
  const objects = new ModelObjects(host);
  const files = new ModelFiles(objects, (path) => frameworks.files.contents(host.string(path)));
  installModels(objects, files);
  installEntities(objects);
  installProperties(objects);
  installRequests(objects);
  return { resolveData: dataSymbols(core, new Map()) };
}
