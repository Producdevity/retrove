import { parsePlist } from "../../../formats/plist/index";
import {
  ArchiveFormatError,
  ArchiveReference,
  ARCHIVE_VERSION,
  archiveArray,
  archiveFields,
  type ArchiveFields,
} from "../../foundation/archives/graph";
import { encodeBinaryPlist } from "../../foundation/archives/plist-writer";

const NULL_INDEX = 0;
const TEXT_KEY = "NS.string";

/** An object of a keyed archive: its class name and the values it was encoded with. */
export interface ArchivedObject {
  readonly index: number;
  readonly className: string;
  /** The class and its superclasses. */
  readonly classes: readonly unknown[];
  readonly fields: ArchiveFields;
}
/** Reads a keyed archive as plain records, leaving it to the caller to build objects. */
export class ArchiveReader {
  readonly #archive: ArchiveFields;
  readonly #objects: readonly unknown[];
  readonly #seen = new Map<number, ArchivedObject>();
  constructor(bytes: Uint8Array) {
    this.#archive = archiveFields(parsePlist(bytes));
    if (this.#archive.$version !== ARCHIVE_VERSION)
      throw new ArchiveFormatError("Unsupported keyed archive format");
    this.#objects = archiveArray(this.#archive.$objects);
  }
  root(): ArchivedObject {
    const root = this.object(archiveFields(this.#archive.$top).root);
    if (!root) throw new ArchiveFormatError("The keyed archive has no root object");
    return root;
  }
  /** What a field holds: the referenced object, or the value itself when it is inline. */
  value(field: unknown): unknown {
    if (!(field instanceof ArchiveReference)) return field;
    return field.index === NULL_INDEX ? undefined : this.#objects[field.index];
  }
  object(field: unknown): ArchivedObject | undefined {
    if (!(field instanceof ArchiveReference) || field.index === NULL_INDEX) return undefined;
    const known = this.#seen.get(field.index);
    if (known) return known;
    const value = this.#objects[field.index];
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const fields = archiveFields(value);
    const cls = this.value(fields.$class);
    const { $classname: className, $classes = [] } = cls ? archiveFields(cls) : {};
    if (typeof className !== "string") return undefined;
    const object = {
      ...{ index: field.index, className, fields },
      classes: archiveArray($classes),
    };
    this.#seen.set(field.index, object);
    return object;
  }
  text(field: unknown): string | undefined {
    const value = this.value(field);
    if (typeof value === "string") return value;
    const text = this.object(field)?.fields[TEXT_KEY];
    return typeof text === "string" ? text : undefined;
  }
  number(field: unknown): number | undefined {
    const value = this.value(field);
    return typeof value === "number" || typeof value === "bigint" ? Number(value) : undefined;
  }
  flag(field: unknown): boolean {
    const value = this.value(field);
    return typeof value === "boolean" ? value : Boolean(this.number(field));
  }
  /** The members of an archived array or set. */
  list(field: unknown): unknown[] {
    const members = this.object(field)?.fields["NS.objects"];
    return members === undefined ? [] : archiveArray(members);
  }
  /** The values of an archived dictionary with string keys. */
  dictionary(field: unknown): Map<string, unknown> {
    const object = this.object(field);
    const keys = object ? archiveArray(object.fields["NS.keys"] ?? []) : [],
      values = this.list(field);
    return new Map(keys.map((key, index) => [this.text(key) ?? "", values[index]]));
  }
  /** The classes of an object and of everything it refers to. */
  classNames(field: unknown): ReadonlySet<string> {
    const names = new Set<string>(),
      seen = new Set<number>(),
      left = [field];
    for (const item of left) {
      const object = this.object(item);
      if (!object || seen.has(object.index)) continue;
      seen.add(object.index);
      names.add(object.className);
      for (const value of Object.values(object.fields))
        left.push(...(Array.isArray(value) ? archiveArray(value) : [value]));
    }
    return names;
  }
  /** An archive whose root is the referenced object, for a decoder that builds real objects. */
  archiveOf(field: unknown): Uint8Array {
    return encodeBinaryPlist({ ...this.#archive, $top: { root: field } });
  }
}
