import type { PlistValue } from "../../../formats/plist/index";
import { parsePlist } from "../../../formats/plist/index";
import { encodeBinaryPlist } from "../../foundation/archives/plist-writer";
import type { Database } from "./database";
import { type ExistingLayout, type Schema } from "./schema";
import { Reserved } from "./schema-names";

const METADATA_VERSION = 1;

export interface Metadata {
  readonly uuid: string;
  readonly values: Readonly<Record<string, PlistValue>>;
}
const index = (table: string, column: string): string =>
  `CREATE INDEX ${table}_${column}_INDEX ON ${table} (${column})`;

/** Creates the tables of a new store. */
export function createTables(database: Database, schema: Schema): void {
  const run = (sql: string): void => void database.all(sql);
  database.transaction(() => {
    for (const table of new Set([...schema.entities.values()].map((entity) => entity.table))) {
      const shape = schema.shapes.get(table) ?? [];
      const columns = shape.map(({ name, type }) => `, ${name} ${type}`).join("");
      run(
        `CREATE TABLE ${table} ( ${Reserved.Key} INTEGER PRIMARY KEY, ${Reserved.Entity} INTEGER, ${Reserved.Version} INTEGER${columns} )`,
      );
      for (const column of shape) if (column.indexed) run(index(table, column.name));
    }
    for (const root of schema.roots)
      if (root.subentities.length) run(index(schema.of(root).table, Reserved.Entity));
    for (const [table, columns] of schema.joins) {
      const [source, target] = columns;
      const list = columns.map((name) => `${name} INTEGER`).join(", ");
      run(`CREATE TABLE ${table} ( ${list}, PRIMARY KEY (${source}, ${target}) )`);
      run(`CREATE INDEX ${table}_${target}_INDEX ON ${table} (${target}, ${source})`);
    }
    run(
      `CREATE TABLE ${Reserved.Keys} (${Reserved.Entity} INTEGER PRIMARY KEY, Z_NAME VARCHAR, Z_SUPER INTEGER, Z_MAX INTEGER)`,
    );
    run(
      `CREATE TABLE ${Reserved.Metadata} (Z_VERSION INTEGER PRIMARY KEY, Z_UUID VARCHAR(255), Z_PLIST BLOB)`,
    );
    for (const { entity, number } of schema.entities.values())
      database.all(`INSERT INTO ${Reserved.Keys} VALUES (?, ?, ?, 0)`, [
        number,
        entity.name,
        entity.superentity ? schema.of(entity.superentity).number : 0,
      ]);
  });
}
/** What an existing file holds, or undefined when it is not a Core Data store. */
export function readLayout(database: Database): ExistingLayout | undefined {
  const tables = database.tables();
  if (!tables.has(Reserved.Keys) || !tables.has(Reserved.Metadata)) return undefined;
  const numbers = database.all(`SELECT Z_NAME, ${Reserved.Entity} FROM ${Reserved.Keys}`);
  return {
    tables,
    numbers: new Map(numbers.map(([name, number]) => [String(name), Number(number)])),
  };
}
const isRecord = (value: unknown): value is Record<string, PlistValue> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function readMetadata(database: Database): Metadata | undefined {
  const [row] = database.all(`SELECT Z_UUID, Z_PLIST FROM ${Reserved.Metadata}`);
  if (!row) return undefined;
  const [uuid, bytes] = row;
  const values = bytes instanceof Uint8Array ? parsePlist(bytes) : {};
  return { uuid: String(uuid), values: isRecord(values) ? values : {} };
}
export function writeMetadata(database: Database, metadata: Metadata): void {
  database.all(`INSERT OR REPLACE INTO ${Reserved.Metadata} VALUES (?, ?, ?)`, [
    METADATA_VERSION,
    metadata.uuid,
    encodeBinaryPlist(metadata.values),
  ]);
}
