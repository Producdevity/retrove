/** The Core Data classes Retrove defines, by the names apps link. */
export const CdClass = {
  Model: "NSManagedObjectModel",
  Entity: "NSEntityDescription",
  Property: "NSPropertyDescription",
  Attribute: "NSAttributeDescription",
  Relationship: "NSRelationshipDescription",
  FetchedProperty: "NSFetchedPropertyDescription",
  ExpressionProperty: "NSExpressionDescription",
  StoreRequest: "NSPersistentStoreRequest",
  FetchRequest: "NSFetchRequest",
  SaveRequest: "NSSaveChangesRequest",
  FetchExpression: "NSFetchRequestExpression",
  Coordinator: "NSPersistentStoreCoordinator",
  Store: "NSPersistentStore",
  Object: "NSManagedObject",
  ObjectId: "NSManagedObjectID",
  Context: "NSManagedObjectContext",
  MergePolicy: "NSMergePolicy",
  MergeConflict: "NSMergeConflict",
  ResultsController: "NSFetchedResultsController",
  MappingModel: "NSMappingModel",
  EntityMapping: "NSEntityMapping",
  PropertyMapping: "NSPropertyMapping",
  MigrationManager: "NSMigrationManager",
  MigrationPolicy: "NSEntityMigrationPolicy",
} as const;

export const COCOA_ERROR_DOMAIN = "NSCocoaErrorDomain";
export const SQLITE_ERROR_DOMAIN = "NSSQLiteErrorDomain";
export const ROOT_CLASS = "NSObject";
export const OBJECT_CLASS_NAME = CdClass.Object;
export const BOOL_MASK = 0xff;
export const HEX = 16;

export const StoreType = {
  SQLite: "SQLite",
  Binary: "Binary",
  InMemory: "InMemory",
} as const;

/** The text of each exported string constant that the frameworks give a value of its own. */
export const Key = {
  AddedStores: "added",
  RemovedStores: "removed",
  ChangedStores: "changed",
  Inserted: "inserted",
  Updated: "updated",
  Deleted: "deleted",
  Refreshed: "refreshed",
  Invalidated: "invalidated",
  InvalidatedAll: "invalidatedAll",
  DetailedErrors: "NSDetailedErrors",
  ValidationObject: "NSValidationErrorObject",
  ValidationKey: "NSValidationErrorKey",
  ValidationPredicate: "NSValidationErrorPredicate",
  ValidationValue: "NSValidationErrorValue",
  AffectedStores: "NSAffectedStoresErrorKey",
  AffectedObjects: "NSAffectedObjectsErrorKey",
  Conflicts: "conflictList",
  StoreType: "NSStoreType",
  StoreUuid: "NSStoreUUID",
  VersionHashes: "NSStoreModelVersionHashes",
  VersionHashesVersion: "NSStoreModelVersionHashesVersion",
  VersionIdentifiers: "NSStoreModelVersionIdentifiers",
  FrameworkVersion: "NSPersistenceFrameworkVersion",
  AutoVacuum: "_NSAutoVacuumLevel",
} as const;

export const Option = {
  ReadOnly: "NSReadOnlyPersistentStoreOption",
  Timeout: "NSPersistentStoreTimeoutOption",
  Pragmas: "NSSQLitePragmasOption",
  IgnoreVersion: "NSIgnorePersistentStoreVersioningOption",
  Migrate: "NSMigratePersistentStoresAutomaticallyOption",
  Infer: "NSInferMappingModelAutomaticallyOption",
} as const;

export const Notice = {
  WillSave: "NSManagedObjectContextWillSaveNotification",
  DidSave: "NSManagingContextDidSaveChangesNotification",
  ObjectsDidChange: "NSObjectsChangedInManagingContextNotification",
  StoresWillChange: "NSPersistentStoreCoordinatorStoresWillChangeNotification",
  StoresDidChange: "NSPersistentStoreCoordinatorStoresDidChangeNotification",
  WillRemoveStore: "NSPersistentStoreCoordinatorWillRemoveStoreNotification",
} as const;

/** NSAttributeType. */
export const AttributeType = {
  Undefined: 0,
  Integer16: 100,
  Integer32: 200,
  Integer64: 300,
  Decimal: 400,
  Double: 500,
  Float: 600,
  String: 700,
  Boolean: 800,
  Date: 900,
  Binary: 1000,
  Transformable: 1800,
  ObjectId: 2000,
} as const;
/** The class of an attribute's values, by attribute type. */
export const VALUE_CLASSES: ReadonlyMap<number, string> = new Map([
  [AttributeType.Integer16, "NSNumber"],
  [AttributeType.Integer32, "NSNumber"],
  [AttributeType.Integer64, "NSNumber"],
  [AttributeType.Decimal, "NSDecimalNumber"],
  [AttributeType.Double, "NSNumber"],
  [AttributeType.Float, "NSNumber"],
  [AttributeType.String, "NSString"],
  [AttributeType.Boolean, "NSNumber"],
  [AttributeType.Date, "NSDate"],
  [AttributeType.Binary, "NSData"],
  [AttributeType.ObjectId, "NSManagedObjectID"],
]);

export const DeleteRule = { NoAction: 0, Nullify: 1, Cascade: 2, Deny: 3 } as const;

/** The Cocoa error codes Core Data reports. */
export const ErrorCode = {
  Validation: 1550,
  MultipleErrors: 1560,
  MissingMandatory: 1570,
  LacksMinimumCount: 1580,
  ExceedsMaximumCount: 1590,
  DeleteDenied: 1600,
  NumberTooLarge: 1610,
  NumberTooSmall: 1620,
  DateTooLate: 1630,
  DateTooSoon: 1640,
  InvalidDate: 1650,
  StringTooLong: 1660,
  StringTooShort: 1670,
  StringPattern: 1680,
  ContextLocking: 132000,
  CoordinatorLocking: 132010,
  ReferentialIntegrity: 133000,
  ExternalRelationship: 133010,
  Merge: 133020,
  InvalidStoreType: 134000,
  TypeMismatch: 134010,
  IncompatibleSchema: 134020,
  Save: 134030,
  IncompleteSave: 134040,
  SaveConflicts: 134050,
  SectionOrder: 134060,
  Operation: 134070,
  Open: 134080,
  Timeout: 134090,
  IncompatibleVersion: 134100,
  Migration: 134110,
  MigrationCancelled: 134120,
  MissingSourceModel: 134130,
  MissingMappingModel: 134140,
  MigrationManagerSource: 134150,
  MigrationManagerDestination: 134160,
  EntityMigrationPolicy: 134170,
  InferredMapping: 134190,
  FileRead: 256,
  FileCorrupt: 259,
  NoSuchFile: 260,
  FileWrite: 512,
} as const;
