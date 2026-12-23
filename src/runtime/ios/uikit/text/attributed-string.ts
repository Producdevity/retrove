import { WORD_BYTES } from "../../abi/scalars";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument, type HostMethod } from "../../objc/host";
import { objectResult, type UIKitHost } from "../host";
import { overridden, type AttributedHost } from "./attributed-host";
import { AttributedText, type Attributes } from "./attributed-model";
import { installMutators } from "./attributed-mutators";
import { installReaders } from "./attributed-readers";
import { ATTRIBUTED, MUTABLE_ATTRIBUTED, type AttributedTools } from "./attributed-tools";
import { LinkedStrings } from "./linked-string";

const DICTIONARY = "NSMutableDictionary";

export interface AttributedStrings {
  model(pointer: number): AttributedText | undefined;
  /** A new autoreleased NSAttributedString holding a copy of `source`. */
  create(source: AttributedText, mutable?: boolean): number;
  plain(pointer: number): string;
  readAttributes(dictionary: number): Promise<Attributes>;
  release(model: AttributedText): Promise<void>;
  /** What an attributed string of any class holds, not to be changed; undefined for nil. */
  source(pointer: number): Promise<AttributedText | undefined>;
  readonly tools: AttributedTools;
}
const RANGE_WORDS = 2;

/** Asks a subclass that keeps its own text for all of it; the attribute values stay with it. */
function snapshot(host: AttributedHost, readAttributes: AttributedTools["readAttributes"]) {
  return (pointer: number): Promise<AttributedText> =>
    host.withWords(RANGE_WORDS, async (range) => {
      const model = new AttributedText({ retain: (value) => value });
      model.text = host.text(objectResult(await host.send(pointer, "string")));
      for (let index = 0; index < model.length;) {
        const dictionary = objectResult(
          await host.send(pointer, "attributesAtIndex:effectiveRange:", [index, range]),
        );
        const end = host.read(range) + host.read(range + WORD_BYTES),
          next = Math.min(model.length, Math.max(index + 1, end));
        model.runs.push({ length: next - index, attributes: await readAttributes(dictionary) });
        index = next;
      }
      return model;
    });
}

const attributesReader =
  (host: UIKitHost): AttributedTools["readAttributes"] =>
  async (dictionary) => {
    const result: Attributes = new Map();
    if (!dictionary) return result;
    const keys = objectResult(await host.send(dictionary, "allKeys"));
    const count = objectResult(await host.send(keys, "count"));
    for (let index = 0; index < count; index++) {
      const key = objectResult(await host.send(keys, "objectAtIndex:", [index]));
      result.set(host.text(key), objectResult(await host.send(dictionary, "objectForKey:", [key])));
    }
    return result;
  };
const dictionaryMaker =
  (host: UIKitHost): AttributedTools["dictionary"] =>
  async (attributes) => {
    const result = objectResult(
      await host.send(host.hostClass(DICTIONARY, "NSObject"), "dictionary"),
    );
    for (const [name, value] of attributes)
      await host.send(result, "setObject:forKey:", [value, host.string(name)]);
    return result;
  };
function checked(model: AttributedText, location: number, length: number): void {
  if (location > model.length || length > model.length - location)
    throw new GuestRaise(
      ExceptionName.Range,
      `Range {${location}, ${length}} out of bounds; string length ${model.length}`,
    );
}

/** NSAttributedString and NSMutableAttributedString over `AttributedText`. */
export function installAttributedStrings(host: AttributedHost): AttributedStrings {
  host.hostClass(ATTRIBUTED, "NSObject");
  host.hostClass(MUTABLE_ATTRIBUTED, ATTRIBUTED);
  const models = new Map<number, AttributedText>();
  const get = (self: number): AttributedText => {
    let value = models.get(self);
    if (!value)
      models.set(self, (value = new AttributedText({ retain: (pointer) => host.retain(pointer) })));
    return value;
  };
  const linked = new LinkedStrings(host, get);
  const flush = async (model: AttributedText): Promise<void> => {
    for (const pointer of model.takeDropped()) await host.release(pointer);
  };
  const readAttributes = attributesReader(host),
    read = snapshot(host, readAttributes);
  const source = (pointer: number) =>
    pointer && overridden(host, pointer, "string") ? read(pointer) : get(pointer);
  const make = (className: string, source?: AttributedText): number => {
    const pointer = host.alloc(host.hostClass(className, "NSObject"));
    if (source) source.copyInto(get(pointer), 0, source.length);
    return host.autorelease(pointer);
  };
  const method = (className: string, selector: string, body: HostMethod) =>
    host.method(className, false, selector, body);
  const tools: AttributedTools = {
    ...{ get, source, linked, readAttributes, checked, flush, make, method },
    dictionary: dictionaryMaker(host),
  };
  installReaders(host, tools);
  installMutators(host, tools);
  installInitializers(host, tools);
  for (const name of ["copy", "copyWithZone:"])
    method(ATTRIBUTED, name, (self) => host.retain(self));
  for (const name of ["copy", "copyWithZone:"])
    method(MUTABLE_ATTRIBUTED, name, async (self) =>
      host.retain(make(ATTRIBUTED, await source(self))),
    );
  for (const name of ["mutableCopy", "mutableCopyWithZone:"])
    method(ATTRIBUTED, name, async (self) =>
      host.retain(make(MUTABLE_ATTRIBUTED, await source(self))),
    );
  method(MUTABLE_ATTRIBUTED, "mutableString", (self) => linked.get(self));
  method(ATTRIBUTED, "dealloc", async (self) => {
    await linked.drop(self);
    const model = models.get(self);
    models.delete(self);
    if (model) {
      model.clear();
      await flush(model);
    }
    host.destroy(self);
  });
  return {
    model: (pointer) => models.get(pointer),
    create: (source, mutable = false) => make(mutable ? MUTABLE_ATTRIBUTED : ATTRIBUTED, source),
    plain: (pointer) => models.get(pointer)?.text ?? "",
    readAttributes,
    release: flush,
    source: async (pointer) => {
      if (!pointer) return undefined;
      return overridden(host, pointer, "string") ? read(pointer) : models.get(pointer);
    },
    tools,
  };
}

function installInitializers(host: UIKitHost, tools: AttributedTools): void {
  const { get, source, readAttributes, method } = tools;
  method(ATTRIBUTED, "init", (self) => {
    get(self);
    return self;
  });
  method(ATTRIBUTED, "initWithString:", (self, args) => {
    get(self).assign(args(Argument.First) ? host.text(args(Argument.First)) : "", undefined);
    return self;
  });
  method(ATTRIBUTED, "initWithString:attributes:", async (self, args) => {
    get(self).assign(
      args(Argument.First) ? host.text(args(Argument.First)) : "",
      await readAttributes(args(Argument.Second)),
    );
    return self;
  });
  method(ATTRIBUTED, "initWithAttributedString:", async (self, args) => {
    const from = await source(args(Argument.First));
    from.copyInto(get(self), 0, from.length);
    return self;
  });
}
