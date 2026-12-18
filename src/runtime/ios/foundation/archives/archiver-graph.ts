import { ExceptionName, GuestRaise } from "../exceptions";
import { CodingContext } from "./coding-context";
import { ArchiveEncoder } from "./encoder";
import type { ArchiverHost, EncoderState } from "./archiver-state";

const WILL_ENCODE = "archiver:willEncodeObject:";
const DID_ENCODE = "archiver:didEncodeObject:";
const SECURE_CLASS_SELECTOR = "supportsSecureCoding";

/** Calls an optional delegate method; undefined when there is no delegate or it lacks the method. */
export function archiverNotifier(host: ArchiverHost, states: ReadonlyMap<number, EncoderState>) {
  return async (pointer: number, selector: string, args: number[]): Promise<number | undefined> => {
    const delegate = states.get(pointer)?.delegate;
    return delegate && host.responds(delegate, selector)
      ? host.send(delegate, selector, args)
      : undefined;
  };
}
async function requireSecureCoding(host: ArchiverHost, object: number, name: string) {
  const cls = await host.send(object, "class", []);
  if (
    host.responds(cls, SECURE_CLASS_SELECTOR) &&
    (await host.send(cls, SECURE_CLASS_SELECTOR, []))
  )
    return;
  throw new GuestRaise(
    ExceptionName.InvalidArchiveOperation,
    `*** NSKeyedArchiver: class '${name}' does not support secure coding but the archiver requires it`,
  );
}
/** The object graph of one archiver, which encodes objects through the archiver's coding methods. */
export function createEncoderGraph(
  host: ArchiverHost,
  states: ReadonlyMap<number, EncoderState>,
  globalNames: ReadonlyMap<string, string>,
  pointer: number,
  contexts: CodingContext[],
): ArchiveEncoder {
  const notify = archiverNotifier(host, states);
  const graph: ArchiveEncoder = new ArchiveEncoder({
    classes: (p) => host.classes(p),
    scalar: (p) => host.scalar(p),
    async encode(object, name, fields) {
      if (states.get(pointer)?.secure) await requireSecureCoding(host, object, name);
      contexts.push(new CodingContext(fields));
      try {
        if (!(await host.builtin(object, name, fields, graph)))
          await host.send(object, "encodeWithCoder:", [pointer]);
      } finally {
        contexts.pop();
      }
    },
    async replace(object) {
      const own = await host.send(object, "replacementObjectForKeyedArchiver:", [pointer]);
      return (await notify(pointer, WILL_ENCODE, [pointer, own])) ?? own;
    },
    async encoded(object) {
      await notify(pointer, DID_ENCODE, [pointer, object]);
    },
    mapped: (name) => states.get(pointer)?.names.get(name) ?? globalNames.get(name),
  });
  return graph;
}
