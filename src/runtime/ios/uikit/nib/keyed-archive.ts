import {
  ARCHIVE_VERSION,
  ArchiveReference,
  CUSTOM_OBJECT_KEY,
  type ArchiveFields,
} from "../../foundation/archives/graph";
import type { NibArchive, NibObject } from "./archive";
const TEXT = new TextDecoder("utf-8", { fatal: true });
const LISTS = new Set(["NSArray", "NSMutableArray", "NSSet", "NSMutableSet"]);
const DICTIONARIES = new Set(["NSDictionary", "NSMutableDictionary"]);
const KEY_AND_VALUE = 2;
export const NibKey = {
  Objects: "UINibObjectsKey",
  TopLevel: "UINibTopLevelObjectsKey",
  Connections: "UINibConnectionsKey",
  VisibleWindows: "UINibVisibleWindowsKey",
  CustomObject: CUSTOM_OBJECT_KEY,
} as const;
function fields(object: NibObject): ArchiveFields {
  return Object.fromEntries(
    object.values.map(([key, value]) => [
      key,
      value instanceof ArchiveReference ? new ArchiveReference(value.index + 1) : value,
    ]),
  );
}
/** Collection items share one key; a dictionary alternates its keys and values. */
function entries(object: NibObject): unknown[] {
  return object.values
    .filter(([key]) => key === "UINibEncoderEmptyKey")
    .map(([, value]) =>
      value instanceof ArchiveReference ? new ArchiveReference(value.index + 1) : value,
    );
}
function string(archive: NibArchive, reference: unknown): string {
  if (!(reference instanceof ArchiveReference)) throw new Error("Missing nib class name.");
  const object = archive.objects[reference.index];
  const value = object?.values.find(([key]) => key === "NS.bytes")?.[1];
  if (object?.className !== "NSString" || !(value instanceof Uint8Array))
    throw new Error("Invalid nib class name.");
  return TEXT.decode(value);
}
export function keyedNib(archive: NibArchive): ArchiveFields {
  const objects: unknown[] = ["$null"],
    classes = new Map<string, ArchiveReference>();
  const converted = archive.objects.map((object) => {
    let name = object.className;
    const value = fields(object);
    if (name === "UIClassSwapper") {
      const raw = Object.fromEntries(object.values);
      name = string(archive, raw.UIClassName);
      if (string(archive, raw.UIOriginalClassName) === "UICustomObject")
        value[NibKey.CustomObject] = true;
    }
    if (name === "NSString" || name === "NSMutableString") {
      const bytes = value["NS.bytes"];
      if (!(bytes instanceof Uint8Array)) throw new Error("Invalid nib string.");
      value["NS.string"] = TEXT.decode(bytes);
    }
    if (LISTS.has(name)) value["NS.objects"] = entries(object);
    if (DICTIONARIES.has(name)) {
      const items = entries(object);
      value["NS.keys"] = items.filter((_, index) => index % KEY_AND_VALUE === 0);
      value["NS.objects"] = items.filter((_, index) => index % KEY_AND_VALUE !== 0);
    }
    return { name, value };
  });
  for (const { value } of converted) objects.push(value);
  for (const { value } of converted)
    for (const [key, item] of Object.entries(value)) {
      if (item instanceof Uint8Array) {
        value[key] = new ArchiveReference(objects.length);
        objects.push(item);
      } else if (item === null) value[key] = new ArchiveReference(0);
    }

  for (const { name, value } of converted) {
    let reference = classes.get(name);
    if (!reference) {
      reference = new ArchiveReference(objects.length);
      classes.set(name, reference);
      objects.push({ $classname: name, $classes: [name] });
    }
    value.$class = reference;
  }
  const root = archive.objects[0];
  if (!root) throw new Error("Empty nib archive.");
  return {
    $archiver: "NSKeyedArchiver",
    $version: ARCHIVE_VERSION,
    $objects: objects,
    $top: fields(root),
  };
}
