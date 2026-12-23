import { CdClass, ErrorCode } from "../constants";
import { CoreDataError } from "../errors";
import { modelFit } from "../model/hashes";
import { entitiesOf } from "../model/structure";
import type { ModelState } from "../model/state";
import { ValueCodec } from "../object/values";
import type { StoreObjects } from "../store/coordinator";
import type { MigrationRequest } from "../store/coordinator-bindings";
import { metadataDictionary } from "../store/metadata";
import { storedModelHashes, type Stores } from "../store/opening";
import { inferMapping, type InferredMapping } from "./inference";
import { StoreRewriter } from "./rewriting";

const COMPILED_MAPPING = "cdm";

export interface MigrationPlan {
  readonly mapping: InferredMapping;
  readonly from: { readonly path: string; readonly type: string };
  readonly to: { readonly path: string; readonly type: string };
  /** The configuration of the new model the store is for. */
  readonly configuration: string | undefined;
}
/** Rewrites stores for a newer version of their model. */
export class Migrator {
  readonly #codec: ValueCodec;
  constructor(
    readonly objects: StoreObjects,
    private readonly stores: Stores,
    private readonly readFile: (path: string) => Promise<Uint8Array | undefined>,
  ) {
    this.#codec = new ValueCodec(objects.host);
  }
  /** What a coordinator does for NSMigratePersistentStoresAutomaticallyOption. */
  async automatic(request: MigrationRequest): Promise<void> {
    const { host, models } = this.objects,
      { mismatch, options, path, type, coordinator, configuration } = request;
    if (options.readOnly)
      throw new CoreDataError(ErrorCode.Migration, "A read-only store cannot be migrated");
    const model = await host.object(
      host.classNamed(CdClass.Model),
      "mergedModelFromBundles:forStoreMetadata:",
      [0, metadataDictionary(host, mismatch.metadata)],
    );
    if (!model)
      throw new CoreDataError(ErrorCode.MissingSourceModel, "Can't find model for source store");
    await this.requireNoCompiled(0);
    if (!options.infers)
      throw new CoreDataError(
        ErrorCode.MissingMappingModel,
        "Can't find mapping model for migration",
      );
    const file = { path, type };
    await this.run({
      mapping: inferMapping(models.models.of(model), coordinator.model),
      ...{ from: file, to: file, configuration },
    });
  }
  /** Stops when a bundle has mapping models made in Xcode, which may ask for more than inference. */
  async requireNoCompiled(bundles: number): Promise<void> {
    const { host } = this.objects;
    const list = bundles
      ? [...host.items(bundles)]
      : [await host.object(host.classNamed("NSBundle"), "mainBundle")];
    for (const bundle of list) {
      const paths = await host.object(bundle, "pathsForResourcesOfType:inDirectory:", [
        host.string(COMPILED_MAPPING),
        0,
      ]);
      if (paths && host.items(paths).length)
        throw new Error("Core Data mapping models from .cdm files are not implemented");
    }
  }
  async run({ mapping, from, to, configuration }: MigrationPlan): Promise<void> {
    const metadata = await this.stores.metadataAt(from.path);
    const opened = { readOnly: false, ignoresVersion: true };
    const source = await this.stores.open({
      ...{ ...from, ...opened, model: mapping.source },
      configuration: this.#configuration(mapping.source, storedModelHashes(metadata)),
    });
    const target = await this.stores.open({
      ...{ ...opened, type: to.type, path: undefined },
      ...{ model: mapping.destination, configuration },
    });
    try {
      target.metadata = {
        uuid: metadata.uuid,
        values: { ...metadata.values, ...target.metadata.values },
      };
      target.writeMetadata();
      await new StoreRewriter(this.#codec, source, target, mapping, this.readFile).run();
      await this.stores.files.replace(to.path, target.file.database.image());
    } finally {
      source.close();
      target.close();
    }
  }
  /** The configuration of a model that a store was made for, if it holds only part of it. */
  #configuration(model: ModelState, hashes: ReadonlyMap<string, Uint8Array>): string | undefined {
    if (modelFit(entitiesOf(model), hashes) !== "different") return undefined;
    return [...model.configurations.keys()].find(
      (name) => modelFit(entitiesOf(model, name), hashes) !== "different",
    );
  }
}
