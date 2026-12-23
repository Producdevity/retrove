import { Accessors } from "../accessors";
import { CdClass, ROOT_CLASS } from "../constants";
import { reporting } from "../errors";
import { Table } from "../host";
import { replaceHeld } from "../model/copies";
import { entityHash } from "../model/hashes";
import type { EntityState, ModelState } from "../model/state";
import { pathOf } from "../store/store-bindings";
import { Argument } from "../../objc/host";
import { floatBits } from "../../abi/scalars";
import { inferMapping, MappingType, type EntityMapping, type InferredMapping } from "./inference";
import type { Migrator } from "./migrator";

const { MappingModel, EntityMapping: Mapping, MigrationManager } = CdClass;
/** The names of inferred entity mappings. */
const PREFIXES: ReadonlyMap<number, string> = new Map([
  [MappingType.Add, "IEM_Add_"],
  [MappingType.Remove, "IEM_Remove_"],
  [MappingType.Copy, "IEM_Copy_"],
  [MappingType.Transform, "IEM_Transform_"],
]);
const mappingName = ({ type, source, destination }: EntityMapping): string =>
  `${PREFIXES.get(type) ?? ""}${(destination ?? source)?.name ?? ""}`;

/** The arguments of the message that migrates a store. */
const MIGRATE_WORDS = 8;

interface MappingState {
  readonly mapping: InferredMapping;
  /** A retained array. */
  readonly entities: number;
}
interface ManagerState {
  readonly source: ModelState;
  readonly destination: ModelState;
  /** Retained guest objects, or 0. */
  mapping: number;
  userInfo: number;
  progress: number;
  storeSpecific: boolean;
}
/** Inferred mapping models, and the manager that migrates a store with one. */
export function installMigration(migrator: Migrator): void {
  const mappings = installMappingModels(migrator);
  installManagers(migrator, mappings);
}
function installEntityMappings(migrator: Migrator): (mapping: EntityMapping) => number {
  const { host } = migrator.objects,
    table = new Table<EntityMapping>(Mapping);
  host.core.registry.hostClass(Mapping, ROOT_CLASS);
  const own = new Accessors<EntityMapping>(host, Mapping, (self) => table.of(self));
  const hash = (entity: EntityState | undefined) => (entity ? host.data(entityHash(entity)) : 0);
  own.text("name", mappingName);
  own.word("mappingType", (state) => state.type);
  own.text("sourceEntityName", (state) => state.source?.name);
  own.text("destinationEntityName", (state) => state.destination?.name);
  own.word("sourceEntityVersionHash", (state) => hash(state.source));
  own.word("destinationEntityVersionHash", (state) => hash(state.destination));
  host.method(Mapping, false, "dealloc", (self) => {
    table.delete(self);
    host.core.ownership.destroy(self);
  });
  return (mapping) => {
    const pointer = host.make(Mapping);
    table.set(pointer, mapping);
    return pointer;
  };
}
function installMappingModels(migrator: Migrator): Table<MappingState> {
  const { host, models } = migrator.objects,
    table = new Table<MappingState>(MappingModel),
    describe = installEntityMappings(migrator);
  host.core.registry.hostClass(MappingModel, ROOT_CLASS);
  host.method(
    MappingModel,
    true,
    "inferredMappingModelForSourceModel:destinationModel:error:",
    (cls, args) =>
      reporting(host, args(Argument.Third), () => {
        const [source, destination] = [args(Argument.First), args(Argument.Second)];
        const mapping = inferMapping(models.models.of(source), models.models.of(destination));
        for (const model of [source, destination]) host.retain(model);
        const pointer = host.autorelease(host.core.ownership.alloc(cls));
        const entities = host.retain(host.array(mapping.entities.map(describe)));
        table.set(pointer, { mapping, entities });
        return pointer;
      }),
  );
  host.method(
    MappingModel,
    true,
    "mappingModelFromBundles:forSourceModel:destinationModel:",
    async (_, args) => {
      await migrator.requireNoCompiled(args(Argument.First));
      return 0;
    },
  );
  host.method(MappingModel, false, "entityMappings", (self) => table.of(self).entities);
  host.method(MappingModel, false, "entityMappingsByName", (self) => {
    const { mapping, entities } = table.of(self),
      pointers = host.items(entities);
    return host.dictionary(
      mapping.entities.map((entity, index) => [mappingName(entity), pointers[index] ?? 0] as const),
    );
  });
  host.method(MappingModel, false, "dealloc", async (self) => {
    const state = table.find(self);
    table.delete(self);
    if (state) {
      await host.release(state.entities);
      for (const model of [state.mapping.source, state.mapping.destination])
        await host.release(models.model(model));
    }
    host.core.ownership.destroy(self);
  });
  return table;
}
function installManagers(migrator: Migrator, mappings: Table<MappingState>): void {
  const { host, models } = migrator.objects,
    table = new Table<ManagerState>(MigrationManager);
  host.core.registry.hostClass(MigrationManager, ROOT_CLASS);
  host.method(MigrationManager, false, "initWithSourceModel:destinationModel:", (self, args) => {
    const [source, destination] = [Argument.First, Argument.Second].map((at) =>
      models.models.of(host.retain(args(at))),
    );
    if (!source || !destination) return 0;
    table.set(self, {
      ...{ source, destination, mapping: 0, userInfo: 0, progress: 0, storeSpecific: true },
    });
    return self;
  });
  const own = new Accessors<ManagerState>(host, MigrationManager, (self) => table.of(self));
  own.word("sourceModel", (state) => models.model(state.source));
  own.word("destinationModel", (state) => models.model(state.destination));
  own.word("mappingModel", (state) => state.mapping);
  own.word("migrationProgress", (state) => floatBits(state.progress));
  own.held("userInfo", "userInfo", (state) => state);
  own.flag(
    "usesStoreSpecificMigrationManager",
    (state) => state.storeSpecific,
    (state, value) => {
      state.storeSpecific = value;
    },
    "usesStoreSpecificMigrationManager",
  );
  host.method(
    MigrationManager,
    false,
    "migrateStoreFromURL:type:options:withMappingModel:toDestinationURL:destinationType:destinationOptions:error:",
    (self, args) => {
      const state = table.of(self),
        [from, type, , mapping, to, wanted, , error] = Array.from(
          { length: MIGRATE_WORDS },
          (_, at) => args(at),
        );
      return reporting(host, error ?? 0, async () => {
        await replaceHeld(host, state, "mapping", mapping ?? 0);
        state.progress = 0;
        await migrator.run({
          mapping: mappings.of(mapping ?? 0).mapping,
          from: { path: await pathOf(migrator.objects, from ?? 0), type: host.text(type ?? 0) },
          to: { path: await pathOf(migrator.objects, to ?? 0), type: host.text(wanted ?? 0) },
          configuration: undefined,
        });
        state.progress = 1;
        return 1;
      });
    },
  );
  host.method(MigrationManager, false, "dealloc", async (self) => {
    const state = table.find(self);
    table.delete(self);
    if (state)
      for (const held of [
        models.model(state.source),
        models.model(state.destination),
        state.mapping,
        state.userInfo,
      ])
        if (held) await host.release(held);
    host.core.ownership.destroy(self);
  });
}
