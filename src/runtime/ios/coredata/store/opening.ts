import type { PlistValue } from "../../../formats/plist/index";
import { ErrorCode, Key, StoreType } from "../constants";
import { CoreDataError } from "../errors";
import type { CdHost } from "../host";
import { hashesOf, modelFit } from "../model/hashes";
import { hashEntries } from "../model/loading";
import type { EntityState, ModelState } from "../model/state";
import { change } from "./changes";
import { createTables, readLayout, readMetadata, writeMetadata, type Metadata } from "./creation";
import type { OpenFiles, StoreFile } from "./file";
import { LayoutMismatch, Schema } from "./schema";
import { StoreState, type StoreSettings } from "./state";

const HASHES_VERSION = 3;
const FRAMEWORK_VERSION = 479;
const AUTO_VACUUM = "2";

export interface OpenRequest extends StoreSettings {
  readonly model: ModelState;
  readonly ignoresVersion: boolean;
}
/** The store was written with another version of the model. */
export class ModelMismatch extends CoreDataError {
  constructor(readonly metadata: Metadata) {
    super(
      ErrorCode.IncompatibleVersion,
      "The model used to open the store is incompatible with the one used to create the store",
    );
  }
}
export const newUuid = (): string => crypto.randomUUID().toUpperCase();
const entitiesFor = (schema: Schema): EntityState[] =>
  [...schema.entities.values()].map((table) => table.entity);

/** The metadata every store keeps, describing the model it was written with. */
export function modelMetadata(
  host: CdHost,
  model: ModelState,
  entities: readonly EntityState[],
  type: string,
): Record<string, PlistValue> {
  const identifiers = model.identifiers
    ? host.items(model.identifiers).map((identifier) => host.text(identifier))
    : [];
  return {
    [Key.FrameworkVersion]: FRAMEWORK_VERSION,
    [Key.VersionHashes]: Object.fromEntries(hashesOf(entities)),
    [Key.VersionHashesVersion]: HASHES_VERSION,
    [Key.VersionIdentifiers]: identifiers,
    [Key.StoreType]: type,
    [Key.AutoVacuum]: AUTO_VACUUM,
  };
}
export const storedModelHashes = (metadata: Metadata): Map<string, Uint8Array> =>
  hashEntries(metadata.values[Key.VersionHashes]);

/** Opens the stores of coordinators, creating the files that do not exist yet. */
export class Stores {
  constructor(
    private readonly host: CdHost,
    readonly files: OpenFiles,
  ) {}
  async open(request: OpenRequest): Promise<StoreState> {
    if (!Object.values<string>(StoreType).includes(request.type))
      throw new CoreDataError(ErrorCode.InvalidStoreType, `Unknown store type ${request.type}`);
    const file = await (request.path === undefined
      ? this.files.inMemory()
      : this.files.open(request.path, !request.readOnly));
    try {
      return await this.#attach(request, file);
    } catch (failure) {
      try {
        if (failure instanceof LayoutMismatch) {
          const metadata = readMetadata(file.database);
          if (metadata && !this.#sameHashes(request, metadata)) throw new ModelMismatch(metadata);
        }
        throw failure;
      } finally {
        file.closeUnheld();
      }
    }
  }
  #sameHashes(request: OpenRequest, metadata: Metadata): boolean {
    const schema = new Schema(request.model, request.configuration);
    return modelFit(entitiesFor(schema), storedModelHashes(metadata)) === "same";
  }
  async #attach(request: OpenRequest, file: StoreFile): Promise<StoreState> {
    const { database } = file,
      tables = database.tables();
    const layout = readLayout(database);
    if (!layout) {
      if (tables.size)
        throw new CoreDataError(ErrorCode.IncompatibleVersion, "The database is not a store");
      if (request.readOnly && request.path !== undefined)
        throw new CoreDataError(ErrorCode.FileCorrupt, "The store is empty");
      return this.#create(request, file);
    }
    const metadata = readMetadata(database);
    if (!metadata) throw new CoreDataError(ErrorCode.FileCorrupt, "The store has no metadata");
    const wanted = new Schema(request.model, request.configuration);
    const fit = modelFit(entitiesFor(wanted), storedModelHashes(metadata));
    if (fit === "different" && !request.ignoresVersion) throw new ModelMismatch(metadata);
    const schema = new Schema(request.model, request.configuration, layout);
    const state = new StoreState(request, file, schema, metadata);
    return this.#kept(state, async () => request.readOnly || file.fold());
  }
  async #create(request: OpenRequest, file: StoreFile): Promise<StoreState> {
    const schema = new Schema(request.model, request.configuration);
    const metadata = {
      uuid: newUuid(),
      values: modelMetadata(this.host, request.model, entitiesFor(schema), request.type),
    };
    const state = new StoreState(request, file, schema, metadata);
    return this.#kept(state, () =>
      change([file], () => {
        createTables(file.database, schema);
        state.writeMetadata();
      }),
    );
  }
  /** Ends the preparations for a store that is already on its file, or takes it off again. */
  async #kept(state: StoreState, prepare: () => Promise<unknown>): Promise<StoreState> {
    try {
      await prepare();
      return state;
    } catch (failure) {
      state.file.release(state.records);
      throw failure;
    }
  }
  /** The metadata of a store file nobody needs to have open. */
  async metadataAt(path: string): Promise<Metadata> {
    const file = await this.files.open(path, false);
    try {
      const { database } = file;
      if (!database.tables().size)
        throw new CoreDataError(ErrorCode.NoSuchFile, `There is no store at ${path}`);
      const metadata = readLayout(database) && readMetadata(database);
      if (!metadata) throw new CoreDataError(ErrorCode.FileCorrupt, "The file is not a store");
      return metadata;
    } finally {
      file.closeUnheld();
    }
  }
  /** Changes the metadata of a store file, and of the store that has it open. */
  async setMetadataAt(path: string, metadata: Metadata): Promise<void> {
    const file = await this.files.open(path, false);
    try {
      if (!readLayout(file.database))
        throw new CoreDataError(ErrorCode.NoSuchFile, `There is no store at ${path}`);
      await change([file], () => writeMetadata(file.database, metadata));
    } finally {
      file.closeUnheld();
    }
  }
}
