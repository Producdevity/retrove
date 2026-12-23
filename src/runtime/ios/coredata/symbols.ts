import { WORD_BYTES } from "../abi/scalars";
import { internedSlots } from "../objc/exported-data";
import type { ObjcCore } from "../objc/core";
import { Key, Notice, Option, SQLITE_ERROR_DOMAIN, StoreType } from "./constants";

/** NSCoreDataVersionNumber of iOS 7.1. */
const VERSION_NUMBER = 479.3;
const VERSION_SYMBOL = "_NSCoreDataVersionNumber";
const DOUBLE_BYTES = 8;

const NAMED: Readonly<Record<string, string>> = {
  NSAddedPersistentStoresKey: Key.AddedStores,
  NSRemovedPersistentStoresKey: Key.RemovedStores,
  NSUUIDChangedPersistentStoresKey: Key.ChangedStores,
  NSInsertedObjectsKey: Key.Inserted,
  NSUpdatedObjectsKey: Key.Updated,
  NSDeletedObjectsKey: Key.Deleted,
  NSRefreshedObjectsKey: Key.Refreshed,
  NSInvalidatedObjectsKey: Key.Invalidated,
  NSInvalidatedAllObjectsKey: Key.InvalidatedAll,
  NSDetailedErrorsKey: Key.DetailedErrors,
  NSValidationObjectErrorKey: Key.ValidationObject,
  NSValidationKeyErrorKey: Key.ValidationKey,
  NSValidationPredicateErrorKey: Key.ValidationPredicate,
  NSValidationValueErrorKey: Key.ValidationValue,
  NSAffectedStoresErrorKey: Key.AffectedStores,
  NSAffectedObjectsErrorKey: Key.AffectedObjects,
  NSPersistentStoreSaveConflictsErrorKey: Key.Conflicts,
  NSStoreTypeKey: Key.StoreType,
  NSStoreUUIDKey: Key.StoreUuid,
  NSStoreModelVersionHashesKey: Key.VersionHashes,
  NSStoreModelVersionIdentifiersKey: Key.VersionIdentifiers,
  NSSQLiteStoreType: StoreType.SQLite,
  NSBinaryStoreType: StoreType.Binary,
  NSInMemoryStoreType: StoreType.InMemory,
  NSSQLiteErrorDomain: SQLITE_ERROR_DOMAIN,
  NSManagedObjectContextWillSaveNotification: Notice.WillSave,
  NSManagedObjectContextDidSaveNotification: Notice.DidSave,
  NSManagedObjectContextObjectsDidChangeNotification: Notice.ObjectsDidChange,
};
/** Constants whose text is their own name. */
const SELF_NAMED: readonly string[] = [
  ...Object.values(Option),
  Notice.StoresWillChange,
  Notice.StoresDidChange,
  Notice.WillRemoveStore,
  "NSSQLiteAnalyzeOption",
  "NSSQLiteManualVacuumOption",
  "NSPersistentStoreFileProtectionKey",
  "NSPersistentStoreForceDestroyOption",
  "NSPersistentStoreOSCompatibility",
  "NSPersistentStoreRebuildFromUbiquitousContentOption",
  "NSPersistentStoreRemoveUbiquitousMetadataOption",
  "NSPersistentStoreUbiquitousContainerIdentifierKey",
  "NSPersistentStoreUbiquitousContentNameKey",
  "NSPersistentStoreUbiquitousContentURLKey",
  "NSPersistentStoreUbiquitousPeerTokenOption",
  "NSPersistentStoreUbiquitousTransitionTypeKey",
  "NSPersistentStoreDidImportUbiquitousContentChangesNotification",
  "NSMigrationDestinationObjectKey",
  "NSMigrationEntityMappingKey",
  "NSMigrationEntityPolicyKey",
  "NSMigrationManagerKey",
  "NSMigrationPropertyMappingKey",
  "NSMigrationSourceObjectKey",
];
export const STRINGS: ReadonlyMap<string, string> = new Map(
  [...Object.entries(NAMED), ...SELF_NAMED.map((name) => [name, name] as const)].map(
    ([name, text]) => [`_${name}`, text],
  ),
);

/** The addresses of the data symbols CoreData exports; `objects` are those that hold an object. */
export function dataSymbols(
  core: ObjcCore,
  objects: ReadonlyMap<string, () => number>,
): (name: string) => number | undefined {
  const { memory } = core,
    intern = internedSlots(core),
    slots = new Map<string, number>();
  const slot = (name: string, bytes: number, fill: (address: number) => void): number => {
    let address = slots.get(name);
    if (address === undefined) {
      address = memory.zero(bytes);
      fill(address);
      slots.set(name, address);
    }
    return address;
  };
  return (name) => {
    const text = STRINGS.get(name);
    if (text !== undefined) return intern(text);
    const object = objects.get(name);
    if (object) return slot(name, WORD_BYTES, (address) => memory.write(address, object()));
    if (name === VERSION_SYMBOL)
      return slot(name, DOUBLE_BYTES, (address) =>
        memory.writeBytes(address, new Uint8Array(new Float64Array([VERSION_NUMBER]).buffer)),
      );
    return undefined;
  };
}
