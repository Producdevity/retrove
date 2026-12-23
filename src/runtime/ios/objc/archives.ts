import { parsePlist } from "../../formats/plist";
import { installArchiver } from "../foundation/archives/archiver";
import { archiveFoundation } from "../foundation/archives/foundation";
import { encodeFoundation } from "../foundation/archives/foundation-encoder";
import { fileURLPath } from "../foundation/file-url-readers";
import { decodedClass } from "../foundation/archives/class-names";
import { installGeometryCoding } from "../foundation/archives/geometry-coding";
import { installUnarchiver } from "../foundation/archives/unarchiver";
import { DataField } from "../foundation/data";
import { readStream } from "../foundation/files/stream-content";
import { installXMLParser } from "../foundation/xml/bindings";
import { NibLoader } from "../uikit/nib/instantiate";
import { macValues, standIn } from "../uikit/nib/mac-values";
import { ClassField } from "./class-registry";
import type { ObjcCore } from "./core";
import { isKind, responds, standardHost } from "./core";
import type { FoundationFrameworks } from "./foundation-frameworks";
import { returned } from "./guest-raise";
import { connectOutlet } from "./outlets";
import { pointerResult } from "./runtime-types";

/** Messages whose result the archive bridges read as an object pointer. */
function pointerSend(core: ObjcCore) {
  return async (receiver: number, selector: string, args?: number[]): Promise<number> =>
    pointerResult(await core.messenger.send(receiver, selector, args));
}
/** The same for coders, whose objects may raise while they are coded. */
function coderSend(core: ObjcCore): ReturnType<typeof pointerSend> {
  return async (receiver, selector, args) =>
    pointerResult(returned(await core.messenger.send(receiver, selector, args)));
}
function dataBytes({ memory }: ObjcCore, pointer: number): Uint8Array {
  return memory.bytes(
    memory.read(pointer + DataField.Bytes),
    memory.read(pointer + DataField.Length),
  );
}
/** The archived class names of an object, from its class up to the root. */
function archivedClasses({ memory, registry }: ObjcCore, pointer: number): string[] {
  const result: string[] = [],
    seen = new Set<number>();
  for (
    let cls = memory.read(pointer);
    cls && !seen.has(cls);
    cls = memory.read(cls + ClassField.Superclass)
  ) {
    seen.add(cls);
    const info = registry.classes.get(cls);
    if (!info) throw new Error("Invalid archived class");
    result.push(info.name);
  }
  return result;
}
function installXML(core: ObjcCore, frameworks: FoundationFrameworks): void {
  const { memory, ownership, data, options } = core;
  installXMLParser({
    ...standardHost(core),
    responds: (pointer, name) => !!pointer && responds(core, pointer, name),
    dataLength: (pointer) => memory.read(pointer + DataField.Length),
    readData: (pointer, length) => memory.bytes(memory.read(pointer + DataField.Bytes), length),
    data: (bytes) => ownership.autorelease(data.archivedData(bytes)),
    contents: async (url) =>
      frameworks.files.contents(await fileURLPath({ send: core.messenger.send }, url)),
    streamContents: (stream) =>
      readStream({ cpu: core.guest.cpu, heap: core.guest.heap, send: core.messenger.send }, stream),
    dictionary: (attributes) => frameworks.foundation.property(attributes),
    error: (code, domain) => frameworks.files.error(code, domain),
    diagnostic: (message, code) => options.diagnostic("warn", "xml", message, { code }),
  });
}
/** The classes that archives name, some of them by a name that iOS or Retrove does not have. */
function archivedNames({ registry: { names } }: ObjcCore) {
  const classFor = (name: string) =>
    names.get(name) ?? names.get(standIn(name)) ?? names.get(decodedClass(name));
  const classNamed = (name: string) => {
    const cls = classFor(name);
    if (!cls) throw new Error(`Unknown archived class ${name}`);
    return cls;
  };
  return { classFor, classNamed };
}
function installNibs(core: ObjcCore, frameworks: FoundationFrameworks) {
  const { memory, registry, ownership, strings, data, late, ipa } = core;
  const { foundation: objects, input, files } = frameworks;
  const send = pointerSend(core);
  const initializeFoundationArchive = archiveFoundation({
    string: (pointer, value) => {
      strings.makeString(value, pointer);
    },
    number: objects.setArchivedNumber,
    date: objects.setArchivedDate,
    data: (pointer, bytes) => {
      data.archivedData(bytes, pointer);
    },
    dictionary: async (pointer, key, value) => {
      await objects.associated(pointer, key, value);
    },
    collection: (pointer, values) => {
      input.items(pointer).push(...values.map(ownership.retain));
    },
  });
  const { classFor, classNamed } = archivedNames(core);
  const initializeMacValue = macValues({ ...standardHost(core), classNamed, send });
  const unarchiver = installUnarchiver({
    ...standardHost(core),
    parse: parsePlist,
    contents: (path) => files.contents(path),
    data: (pointer) => dataBytes(core, pointer),
    classNamed,
    className: (classPointer) => registry.classes.get(classPointer)?.name ?? "",
    hasClass: (name) => classFor(name) !== undefined,
    loadClass: async (name) => {
      if (classFor(name) === undefined) await late.bindings.classNamed?.(name);
    },
    send: coderSend(core),
    responds: (pointer, name) => !!pointer && responds(core, pointer, name),
    error: (code, domain) => files.error(code, domain),
    cString: memory.cString,
    cStringOf: (value) => core.guest.heap.string(value),
    freeCString: (pointer) => core.guest.heap.free(pointer),
    writeBytes: memory.writeBytes,
    scalar: (value) =>
      value instanceof Uint8Array
        ? ownership.autorelease(data.archivedData(value))
        : objects.property(value),
    initializeBuiltin: async (pointer, name, fields, graph) =>
      (await late.nibs().initialize(pointer, name, fields, graph)) ??
      (await initializeMacValue(pointer, name, fields, graph)) ??
      initializeFoundationArchive(pointer, name, fields, graph),
  });
  const nibs = (late.bindings.nibs = new NibLoader({
    ...standardHost(core),
    selector: registry.selector,
    items: input.items,
    ipa,
    parse: parsePlist,
    openArchive: (source) => unarchiver.open(source),
    setOutlet: (self, key, value) =>
      connectOutlet(
        {
          read: memory.read,
          write: memory.write,
          cString: memory.cString,
          responds: (pointer, name) => responds(core, pointer, name),
          send: core.messenger.send,
          retain: ownership.retain,
          release: ownership.releaseFromHost,
        },
        self,
        key,
        value,
      ),
  }));
  return { nibs, fill: unarchiver.fill };
}
function installArchiving(core: ObjcCore, frameworks: FoundationFrameworks) {
  const { memory, registry, ownership, strings, data } = core;
  const { foundation: objects, input, files } = frameworks;
  const send = pointerSend(core);
  const encode = installArchiver({
    ...standardHost(core),
    send: coderSend(core),
    propertyList: objects.plist,
    responds: (pointer, name) => !!pointer && responds(core, pointer, name),
    className: (classPointer) => registry.classes.get(classPointer)?.name ?? "",
    hasClass: (name) => registry.names.has(name),
    classNamed: (name) => {
      const cls = registry.names.get(name);
      if (!cls) throw new Error(`Unknown archived class ${name}`);
      return cls;
    },
    read: memory.read,
    bytes: memory.bytes,
    cString: memory.cString,
    classes: (pointer) => archivedClasses(core, pointer),
    scalar: (pointer) =>
      isKind(core, pointer, "NSString") && !isKind(core, pointer, "NSMutableString")
        ? strings.text(pointer)
        : objects.archiveNumber(pointer),
    builtin: encodeFoundation({
      text: strings.text,
      data: (pointer) => dataBytes(core, pointer),
      date: objects.archiveDate,
      entries: objects.archiveEntries,
      items: input.items,
    }),
    data: (bytes) => ownership.autorelease(data.archivedData(bytes)),
    replaceData: (pointer, bytes) => {
      data.resizeData(pointer, bytes.length);
      memory.writeBytes(memory.read(pointer + DataField.Bytes), bytes);
    },
    writeFile: (path, bytes) => files.writeArchive(path, bytes),
  });
  installGeometryCoding({
    method: registry.method,
    string: strings.string,
    text: strings.text,
    write: memory.write,
    send,
    structure: (cls, selector, implementation) =>
      registry.method(cls, false, selector, implementation),
  });
  return encode;
}
/** The classes keyed archives lay out by themselves; an app's subclass calls their methods. */
const CONTAINERS = [
  "NSArray",
  "NSMutableArray",
  "NSSet",
  "NSMutableSet",
  "NSDictionary",
  "NSMutableDictionary",
  "NSString",
  "NSMutableString",
  "NSData",
  "NSMutableData",
  "NSDate",
  "NSNumber",
  "NSNull",
] as const;
type ContainerCoder = (coder: number, object: number, name: string) => Promise<unknown>;
function installContainerCoding(
  core: ObjcCore,
  encode: ContainerCoder,
  fill: ContainerCoder,
): void {
  const { method } = core.registry;
  for (const name of CONTAINERS) {
    method(name, false, "encodeWithCoder:", async (self, args) => {
      await encode(args(0), self, name);
    });
    method(name, false, "initWithCoder:", async (self, args) => {
      await fill(args(0), self, name);
      return self;
    });
    method(name, true, "supportsSecureCoding", () => 1);
  }
}
/** XML parsing, keyed archives and nibs, in the order their classes register. */
export function installArchives(core: ObjcCore, frameworks: FoundationFrameworks): NibLoader {
  installXML(core, frameworks);
  const { nibs, fill } = installNibs(core, frameworks);
  installContainerCoding(core, installArchiving(core, frameworks), fill);
  return nibs;
}
