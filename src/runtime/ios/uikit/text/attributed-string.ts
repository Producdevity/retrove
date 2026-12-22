import { WORD_BYTES } from "../../abi/scalars";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument, type HostMethod } from "../../objc/host";
import { objectResult, type UIKitHost } from "../host";
import { LinkedStrings, type LinkedTextHost } from "./linked-string";
import { AttributedText, type Attributes } from "./attributed-model";

export const ATTRIBUTED = "NSAttributedString";
export const MUTABLE_ATTRIBUTED = "NSMutableAttributedString";
const DICTIONARY = "NSMutableDictionary";

export interface AttributedStrings {
  model(pointer: number): AttributedText | undefined;
  /** A new autoreleased NSAttributedString holding a copy of `source`. */
  create(source: AttributedText, mutable?: boolean): number;
  plain(pointer: number): string;
  readAttributes(dictionary: number): Promise<Attributes>;
  release(model: AttributedText): Promise<void>;
}

/** NSAttributedString and NSMutableAttributedString over `AttributedText`. */
export function installAttributedStrings(host: LinkedTextHost): AttributedStrings {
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
  const readAttributes = async (dictionary: number): Promise<Attributes> => {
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
  const dictionary = async (attributes: Attributes): Promise<number> => {
    const result = objectResult(
      await host.send(host.hostClass(DICTIONARY, "NSObject"), "dictionary"),
    );
    for (const [name, value] of attributes)
      await host.send(result, "setObject:forKey:", [value, host.string(name)]);
    return result;
  };
  const checked = (model: AttributedText, location: number, length: number): void => {
    if (location > model.length || length > model.length - location)
      throw new GuestRaise(
        ExceptionName.Range,
        `Range {${location}, ${length}} out of bounds; string length ${model.length}`,
      );
  };
  const make = (className: string, source?: AttributedText): number => {
    const pointer = host.alloc(host.hostClass(className, "NSObject"));
    if (source) source.copyInto(get(pointer), 0, source.length);
    return host.autorelease(pointer);
  };
  const method = (className: string, selector: string, body: HostMethod) =>
    host.method(className, false, selector, body);
  installReaders(host, { get, dictionary, checked, flush, make, method });
  installMutators(host, { linked, get, readAttributes, checked, flush, method });
  installInitializers(host, { get, readAttributes, flush, method });
  for (const name of ["copy", "copyWithZone:"])
    method(ATTRIBUTED, name, (self) => host.retain(self));
  for (const name of ["copy", "copyWithZone:"])
    method(MUTABLE_ATTRIBUTED, name, (self) => host.retain(make(ATTRIBUTED, get(self))));
  method(ATTRIBUTED, "mutableCopy", (self) => host.retain(make(MUTABLE_ATTRIBUTED, get(self))));
  method(ATTRIBUTED, "mutableCopyWithZone:", (self) =>
    host.retain(make(MUTABLE_ATTRIBUTED, get(self))),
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
  };
}

interface Tools {
  readonly get: (self: number) => AttributedText;
  readonly flush: (model: AttributedText) => Promise<void>;
  readonly method: (className: string, selector: string, body: HostMethod) => void;
}
interface ReaderTools extends Tools {
  readonly dictionary: (attributes: Attributes) => Promise<number>;
  readonly checked: (model: AttributedText, location: number, length: number) => void;
  readonly make: (className: string, source?: AttributedText) => number;
}
interface ReadTools extends Tools {
  readonly readAttributes: (dictionary: number) => Promise<Attributes>;
}

function installInitializers(host: UIKitHost, tools: ReadTools): void {
  const { get, readAttributes, flush, method } = tools;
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
    const source = get(args(Argument.First));
    source.copyInto(get(self), 0, source.length);
    await flush(source);
    return self;
  });
}

function installReaders(host: UIKitHost, tools: ReaderTools): void {
  const { get, dictionary, checked, make, method } = tools;
  method(ATTRIBUTED, "string", (self) => host.string(get(self).text));
  method(ATTRIBUTED, "length", (self) => get(self).length);
  const writeRange = (pointer: number, start: number, end: number) => {
    if (!pointer) return;
    host.write(pointer, start);
    host.write(pointer + WORD_BYTES, end - start);
  };
  const clipped = (
    model: AttributedText,
    args: (index: number) => number,
    out: number,
    start: number,
    end: number,
  ) => {
    const from = args(Argument.Fourth),
      to = from + args(Argument.Fifth);
    checked(model, from, args(Argument.Fifth));
    writeRange(out, Math.max(start, from), Math.min(end, to));
  };
  const at = (self: number, index: number) => {
    const model = get(self);
    if (index >= model.length)
      throw new GuestRaise(
        ExceptionName.Range,
        `Index ${index} out of bounds; string length ${model.length}`,
      );
    return model;
  };
  method(ATTRIBUTED, "attributesAtIndex:effectiveRange:", (self, args) => {
    const found = at(self, args(Argument.First)).at(args(Argument.First));
    writeRange(
      args(Argument.Second),
      found?.start ?? 0,
      (found?.start ?? 0) + (found?.length ?? 0),
    );
    return dictionary(found?.attributes ?? new Map());
  });
  method(ATTRIBUTED, "attribute:atIndex:effectiveRange:", (self, args) => {
    const model = at(self, args(Argument.Second)),
      found = model.effectiveFor(args(Argument.Second), host.text(args(Argument.First)));
    writeRange(args(Argument.Third), found.start, found.end);
    return found.value ?? 0;
  });
  method(ATTRIBUTED, "attribute:atIndex:longestEffectiveRange:inRange:", (self, args) => {
    const model = at(self, args(Argument.Second)),
      found = model.effectiveFor(args(Argument.Second), host.text(args(Argument.First)));
    clipped(model, args, args(Argument.Third), found.start, found.end);
    return found.value ?? 0;
  });
  method(ATTRIBUTED, "attributesAtIndex:longestEffectiveRange:inRange:", (self, args) => {
    const model = at(self, args(Argument.First)),
      found = model.at(args(Argument.First));
    clipped(
      model,
      (index) => args(index - 1),
      args(Argument.Second),
      found?.start ?? 0,
      (found?.start ?? 0) + (found?.length ?? 0),
    );
    return dictionary(found?.attributes ?? new Map());
  });
  method(ATTRIBUTED, "attributedSubstringFromRange:", (self, args) => {
    const model = get(self);
    checked(model, args(Argument.First), args(Argument.Second));
    const part = make(ATTRIBUTED);
    model.copyInto(get(part), args(Argument.First), args(Argument.Second));
    return part;
  });
  method(ATTRIBUTED, "isEqualToAttributedString:", (self, args) =>
    Number(Boolean(args(Argument.First)) && get(self).equals(get(args(Argument.First)))),
  );
  method(ATTRIBUTED, "isEqual:", (self, args) =>
    Number(
      self === args(Argument.First) ||
        (Boolean(args(Argument.First)) && get(self).equals(get(args(Argument.First)))),
    ),
  );
}

interface MutatorTools extends ReadTools, Pick<ReaderTools, "checked"> {
  readonly linked: LinkedStrings;
}
function installMutators(host: UIKitHost, tools: MutatorTools): void {
  const { linked, get, readAttributes, checked, flush } = tools;
  const mutate = (
    selector: string,
    change: (model: AttributedText, args: (index: number) => number) => void | Promise<void>,
  ) =>
    tools.method(MUTABLE_ATTRIBUTED, selector, async (self, args) => {
      const model = get(self);
      await change(model, args);
      linked.refresh(self);
      await flush(model);
    });
  mutate("replaceCharactersInRange:withString:", (model, args) => {
    checked(model, args(Argument.First), args(Argument.Second));
    model.replace(
      args(Argument.First),
      args(Argument.Second),
      args(Argument.Third) ? host.text(args(Argument.Third)) : "",
    );
  });
  mutate("replaceCharactersInRange:withAttributedString:", (model, args) => {
    checked(model, args(Argument.First), args(Argument.Second));
    const source = get(args(Argument.Third));
    model.replace(args(Argument.First), args(Argument.Second), source.text, source);
  });
  mutate("deleteCharactersInRange:", (model, args) => {
    checked(model, args(Argument.First), args(Argument.Second));
    model.replace(args(Argument.First), args(Argument.Second), "");
  });
  mutate("appendAttributedString:", (model, args) => {
    const source = get(args(Argument.First));
    model.replace(model.length, 0, source.text, source);
  });
  mutate("insertAttributedString:atIndex:", (model, args) => {
    checked(model, args(Argument.Second), 0);
    const source = get(args(Argument.First));
    model.replace(args(Argument.Second), 0, source.text, source);
  });
  mutate("setAttributedString:", (model, args) => {
    const source = get(args(Argument.First));
    const copy = new AttributedText({ retain: (pointer) => host.retain(pointer) });
    source.copyInto(copy, 0, source.length);
    model.replace(0, model.length, copy.text, copy);
    copy.clear();
    model.dropped.push(...copy.takeDropped());
  });
  mutate("setAttributes:range:", async (model, args) => {
    checked(model, args(Argument.Second), args(Argument.Third));
    model.setAttributes(
      args(Argument.Second),
      args(Argument.Third),
      await readAttributes(args(Argument.First)),
    );
  });
  mutate("addAttributes:range:", async (model, args) => {
    checked(model, args(Argument.Second), args(Argument.Third));
    model.add(
      args(Argument.Second),
      args(Argument.Third),
      await readAttributes(args(Argument.First)),
    );
  });
  mutate("addAttribute:value:range:", (model, args) => {
    checked(model, args(Argument.Third), args(Argument.Fourth));
    model.add(
      args(Argument.Third),
      args(Argument.Fourth),
      new Map([[host.text(args(Argument.First)), args(Argument.Second)]]),
    );
  });
  mutate("removeAttribute:range:", (model, args) => {
    checked(model, args(Argument.Second), args(Argument.Third));
    model.remove(args(Argument.Second), args(Argument.Third), host.text(args(Argument.First)));
  });
  for (const selector of ["beginEditing", "endEditing"])
    tools.method(MUTABLE_ATTRIBUTED, selector, () => undefined);
}
