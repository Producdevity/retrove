import { Argument } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../exceptions";
import {
  UNARCHIVER,
  type Decoder,
  type DecoderStates,
  type UnarchiverHost,
} from "./unarchiver-state";

const DECODE_OBJECT = "unarchiver:didDecodeObject:";
const CANNOT_DECODE = "unarchiver:cannotDecodeObjectOfClassName:originalClasses:";

/** Calls an optional delegate method; undefined when there is no delegate or it lacks the method. */
export async function notifyDelegate(
  host: UnarchiverHost,
  decoder: Decoder | undefined,
  selector: string,
  args: number[],
): Promise<number | undefined> {
  const delegate = decoder?.delegate;
  return delegate && host.responds(delegate, selector)
    ? host.send(delegate, selector, args)
    : undefined;
}

/** The class named by an archive: a mapping first, then the runtime, then the delegate. */
export function classResolver(
  host: UnarchiverHost,
  globals: ReadonlyMap<string, number>,
  decoders: ReadonlyMap<number, Decoder>,
  pointer: number,
) {
  return async (name: string, classes: string[]): Promise<string> => {
    const decoder = decoders.get(pointer);
    const mapped = decoder?.classes.get(name) ?? globals.get(name);
    if (mapped) return host.className(mapped);
    if (host.hasClass(name)) return name;
    const substitute = await notifyDelegate(host, decoder, CANNOT_DECODE, [
      pointer,
      host.string(name),
      host.scalar(classes),
    ]);
    if (substitute) return host.className(substitute);
    throw new GuestRaise(
      ExceptionName.InvalidUnarchiveOperation,
      `*** -[NSKeyedUnarchiver decodeObjectForKey:]: cannot decode object of class (${name}); the class may be defined in source code or a library that is not linked`,
    );
  };
}
/** The delegate's replacement for a decoded object, retained for the graph; 0 keeps the object. */
export async function replacement(
  host: UnarchiverHost,
  decoder: Decoder | undefined,
  pointer: number,
  object: number,
): Promise<number> {
  const result = await notifyDelegate(host, decoder, DECODE_OBJECT, [pointer, object]);
  return result && result !== object ? host.retain(result) : 0;
}

/** Class mappings, delegate and the unusable -init of NSKeyedUnarchiver. */
export function installUnarchiverOptions(
  host: UnarchiverHost,
  state: DecoderStates,
  globals: Map<string, number>,
) {
  const setClass = (names: Map<string, number>, args: (index: number) => number) => {
    const name = host.text(args(Argument.Second)),
      cls = args(Argument.First);
    if (cls) names.set(name, cls);
    else names.delete(name);
  };
  const classFor = (names: ReadonlyMap<string, number>, args: (index: number) => number) =>
    names.get(host.text(args(Argument.First))) ?? 0;
  host.method(UNARCHIVER, true, "setClass:forClassName:", (_, args) => setClass(globals, args));
  host.method(UNARCHIVER, true, "classForClassName:", (_, args) => classFor(globals, args));
  host.method(UNARCHIVER, false, "setClass:forClassName:", (self, args) =>
    setClass(state(self).classes, args),
  );
  host.method(UNARCHIVER, false, "classForClassName:", (self, args) =>
    classFor(state(self).classes, args),
  );
  host.method(UNARCHIVER, false, "delegate", (self) => state(self).delegate);
  host.method(UNARCHIVER, false, "setDelegate:", (self, args) => {
    state(self).delegate = args(Argument.First);
  });
  host.method(UNARCHIVER, false, "init", () => {
    throw new GuestRaise(
      ExceptionName.InvalidArgument,
      "*** -[NSKeyedUnarchiver init]: cannot use -init for initialization",
    );
  });
}
