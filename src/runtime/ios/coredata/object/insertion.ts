import { CdClass } from "../constants";
import { invalid } from "../host";
import { Argument } from "../../objc/host";
import type { Contexts } from "../context/contexts";
import type { EntityState } from "../model/state";
import type { ContextState } from "./state";

/** The entity a context's model has under a name. */
export function entityNamed(context: ContextState, name: string): EntityState {
  let top = context;
  while (top.parent) top = top.parent;
  if (!top.coordinator)
    throw invalid(
      `+entityForName: nil is not a legal NSPersistentStoreCoordinator for searching for entity name '${name}'`,
    );
  const entity = top.coordinator.model.entities.get(name);
  if (!entity)
    throw invalid(`+entityForName: could not find an entity named '${name}' in this model.`);
  return entity;
}
/** The class methods of NSEntityDescription that need a context. */
export function installInsertion(contexts: Contexts): void {
  const { host, models, classes } = contexts.objects;
  const find = (name: number, context: number): EntityState => {
    if (!context)
      throw invalid(
        `+entityForName: nil is not a legal NSManagedObjectContext parameter searching for entity name '${host.textOrNil(name) ?? "(null)"}'`,
      );
    return entityNamed(contexts.table.of(context), host.text(name));
  };
  host.method(CdClass.Entity, true, "entityForName:inManagedObjectContext:", (_, args) =>
    models.entity(find(args(Argument.First), args(Argument.Second))),
  );
  host.method(
    CdClass.Entity,
    true,
    "insertNewObjectForEntityForName:inManagedObjectContext:",
    async (_, args) => {
      const context = args(Argument.Second),
        entity = find(args(Argument.First), context);
      if (entity.abstract)
        throw invalid(`Cannot insert an object of the abstract entity ${entity.name}`);
      const object = await host.object(classes.base(entity), "alloc");
      return host.autorelease(
        await host.object(object, "initWithEntity:insertIntoManagedObjectContext:", [
          models.entity(entity),
          context,
        ]),
      );
    },
  );
}
