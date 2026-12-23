import { Argument } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../exceptions";
import { ErrorDomain } from "../host/constants";
import { CodingContext } from "./coding-context";
import { installCoderBase } from "./coder-base";
import { ArchiveFormatError, ArchiveGraph } from "./graph";
import { installLifecycle } from "./unarchiver-lifecycle";
import { classResolver, replacement } from "./unarchiver-options";
import { UNARCHIVER, type Decoder, type UnarchiverHost } from "./unarchiver-state";

const CODER = "NSCoder";
/** NSCoderReadCorruptError. */
const READ_CORRUPT_ERROR = 4864;

function parseArchive(host: UnarchiverHost, bytes: Uint8Array): unknown {
  try {
    return host.parse(bytes);
  } catch (error) {
    if (error instanceof ArchiveFormatError) throw error;
    throw new ArchiveFormatError(error instanceof Error ? error.message : String(error));
  }
}
function isCorruptArchive(error: unknown): boolean {
  return (
    error instanceof ArchiveFormatError ||
    (error instanceof GuestRaise &&
      (error.exception === ExceptionName.InvalidArgument ||
        error.exception === ExceptionName.InvalidUnarchiveOperation))
  );
}

export function installUnarchiver(host: UnarchiverHost) {
  const decoders = new Map<number, Decoder>();
  const globalClasses = new Map<string, number>();
  host.hostClass(CODER, "NSObject");
  const unarchiverClass = host.hostClass(UNARCHIVER, CODER);
  installCoderBase(host);
  function state(pointer: number) {
    const value = decoders.get(pointer);
    if (!value || value.finished) throw Error("Keyed unarchiver is not reading an archive");
    return value;
  }
  const initializeArchive = (pointer: number, source: unknown) =>
    beginArchive(host, decoders, globalClasses, pointer, source);
  async function root(bytes: Uint8Array | undefined) {
    if (!bytes) return 0;
    const coder = host.alloc(unarchiverClass);
    try {
      initializeArchive(coder, parseArchive(host, bytes));
      const decoder = state(coder);
      return host.autorelease(host.retain(await decoder.graph.decode(decoder.graph.top.root)));
    } finally {
      await host.release(coder);
    }
  }
  host.method(UNARCHIVER, true, "unarchiveObjectWithFile:", async (_, args) =>
    root(await host.contents(args(Argument.First))),
  );
  host.method(UNARCHIVER, true, "unarchiveObjectWithData:", (_, args) =>
    root(host.data(args(Argument.First))),
  );
  host.method(UNARCHIVER, true, "unarchiveTopLevelObjectWithData:error:", async (_, args) => {
    try {
      return await root(host.data(args(Argument.First)));
    } catch (error) {
      if (!isCorruptArchive(error)) throw error;
      if (args(Argument.Second))
        host.write(args(Argument.Second), host.error(READ_CORRUPT_ERROR, ErrorDomain.Cocoa));
      return 0;
    }
  });
  host.method(UNARCHIVER, false, "initForReadingWithData:", (self, args) =>
    initializeArchive(self, parseArchive(host, host.data(args(Argument.First)))),
  );
  installLifecycle(host, decoders, state, globalClasses);
  return {
    /** Fills a subclass of a class with a layout of its own from the object being decoded. */
    fill: (coder: number, object: number, name: string) => {
      const { graph, contexts } = state(coder);
      return host.initializeBuiltin(object, name, contexts.at(-1)?.fields ?? {}, graph);
    },
    open: (source: unknown) => openArchive(host, unarchiverClass, initializeArchive, state, source),
  };
}
function openArchive(
  host: UnarchiverHost,
  klass: number,
  initialize: (pointer: number, source: unknown) => number,
  state: (pointer: number) => Decoder,
  source: unknown,
) {
  const pointer = host.alloc(klass);
  try {
    initialize(pointer, source);
    return { pointer, graph: state(pointer).graph };
  } catch (error) {
    host.destroy(pointer);
    throw error;
  }
}
function beginArchive(
  host: UnarchiverHost,
  decoders: Map<number, Decoder>,
  globalClasses: ReadonlyMap<string, number>,
  pointer: number,
  source: unknown,
) {
  if (decoders.has(pointer)) throw Error("Keyed unarchiver initialized twice");
  const contexts: CodingContext[] = [];
  const graph: ArchiveGraph = new ArchiveGraph(source, {
    scalar: (value) => host.retain(host.scalar(value)),
    allocate: (name) => host.alloc(host.classNamed(name)),
    hasClass: (name) => host.hasClass(name),
    loadClass: (name) => host.loadClass(name),
    release: (value) => host.release(value),
    resolve: classResolver(host, globalClasses, decoders, pointer),
    decoded: (object) => replacement(host, decoders.get(pointer), pointer, object),
    async initialize(object, name, fields) {
      contexts.push(new CodingContext(fields));
      try {
        const builtin = await host.initializeBuiltin(object, name, fields, graph);
        if (builtin !== undefined) return builtin;
        const initialized = await host.send(object, "initWithCoder:", [pointer]);
        return initialized && host.send(initialized, "awakeAfterUsingCoder:", [pointer]);
      } finally {
        contexts.pop();
      }
    },
  });
  contexts.push(new CodingContext(graph.top));
  decoders.set(pointer, {
    graph,
    contexts,
    finished: false,
    secure: false,
    delegate: 0,
    classes: new Map(),
    buffers: new Map(),
  });
  return pointer;
}
