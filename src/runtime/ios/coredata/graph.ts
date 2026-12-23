import { CdClass, ROOT_CLASS } from "./constants";
import { Conflicts } from "./context/conflicts";
import { installContexts, type ContextParts } from "./context/context-bindings";
import { Contexts } from "./context/contexts";
import { ParentSave } from "./context/parent";
import { Processing } from "./context/processing";
import { ContextQueues } from "./context/queues";
import { installSave } from "./context/save-binding";
import { Steps } from "./context/steps";
import { Refreshing } from "./context/refreshing";
import { Saving } from "./context/saving";
import { UndoRecords } from "./context/undo";
import { Requests } from "./fetch/executing";
import { installFetching } from "./fetch/fetch-bindings";
import type { ModelObjects } from "./model/objects";
import { AccessorMethods } from "./object/accessor-methods";
import { Changes } from "./object/changes";
import { ObjectClasses } from "./object/classes";
import { installRelationshipCollections } from "./object/collections";
import { installInsertion } from "./object/insertion";
import { installObjects } from "./object/object-bindings";
import { Objects } from "./object/objects";
import { Properties } from "./object/properties";
import { Relationships } from "./object/relationships";
import { Validator } from "./object/validation";
import { installResultsControllers } from "./results/result-bindings";
import type { StoreObjects } from "./store/coordinator";

/** Managed objects and the contexts they live in. */
export function installObjectGraph(
  models: ModelObjects,
  stores: StoreObjects,
  readFile: (path: string) => Promise<Uint8Array | undefined>,
): ContextParts {
  const { host } = models,
    classes = new ObjectClasses(host),
    changes = new Changes(new Objects(models, stores, classes, readFile)),
    properties = new Properties(changes, new Relationships(changes)),
    contexts = new Contexts(properties),
    validator = new Validator(properties);
  new AccessorMethods(properties, classes).install();
  host.core.registry.hostClass(CdClass.Context, ROOT_CLASS);
  installObjects(properties, contexts);
  installRelationshipCollections(properties);
  validator.install();
  new Processing(contexts, new UndoRecords(contexts)).install();
  const conflicts = new Conflicts(contexts);
  conflicts.install();
  const saving = new Saving(contexts, validator, conflicts),
    queues = new ContextQueues(contexts, new Steps(host)),
    parts = { contexts, saving, refreshing: new Refreshing(contexts), conflicts };
  installContexts(parts);
  queues.install();
  installSave({ contexts, saving, queues, parents: new ParentSave(contexts) });
  installInsertion(contexts);
  const requests = new Requests(contexts, parts.refreshing);
  installFetching(requests);
  installResultsControllers(requests);
  return parts;
}
