import { Argument } from "../../objc/host";
import { encodeXmlPlist } from "../../../formats/plist/xml-writer";
import { PropertyListFormat } from "../property-list-serialization";
import { CodingContext } from "./coding-context";
import { encodeBinaryPlist } from "./plist-writer";
import { archiverNotifier, createEncoderGraph } from "./archiver-graph";
import { installArchiverOptions, DEFAULT_OUTPUT_FORMAT } from "./archiver-options";
import { ARCHIVER, type ArchiverHost, type EncoderState } from "./archiver-state";
import { installUnkeyedValues } from "./archiver-unkeyed";
import { installKeyedValues } from "./archiver-values";
import { installCoderVersions } from "./coder-base";

const WILL_FINISH = "archiverWillFinish:";
const DID_FINISH = "archiverDidFinish:";

function installRootArchiving(
  host: ArchiverHost,
  root: (pointer: number) => Promise<Uint8Array>,
): void {
  host.method(ARCHIVER, true, "archivedDataWithRootObject:", async (_, args) =>
    host.data(await root(args(Argument.First))),
  );
  host.method(ARCHIVER, true, "archiveRootObject:toFile:", async (_, args) =>
    Number(await host.writeFile(args(Argument.Second), await root(args(Argument.First)))),
  );
}
export function installArchiver(host: ArchiverHost) {
  const archiverClass = host.hostClass(ARCHIVER, "NSCoder");
  const states = new Map<number, EncoderState>();
  const globalNames = new Map<string, string>();
  const notify = archiverNotifier(host, states);
  function known(pointer: number) {
    const value = states.get(pointer);
    if (!value) throw Error("Keyed archiver is not initialized");
    return value;
  }
  function state(pointer: number) {
    const value = known(pointer);
    if (value.finished) throw Error("Keyed archiver is not writing an archive");
    return value;
  }
  function initialize(pointer: number, data = 0) {
    if (states.has(pointer)) throw Error("Keyed archiver initialized twice");
    const contexts: CodingContext[] = [];
    const graph = createEncoderGraph(host, states, globalNames, pointer, contexts);
    contexts.push(new CodingContext(graph.top));
    states.set(pointer, {
      graph,
      contexts,
      data: host.retain(data),
      finished: false,
      delegate: 0,
      names: new Map(),
      format: DEFAULT_OUTPUT_FORMAT,
      secure: false,
    });
    return pointer;
  }
  async function root(pointer: number) {
    const coder = initialize(host.alloc(archiverClass));
    try {
      const { graph } = state(coder);
      graph.top.root = await graph.encode(pointer);
      return encodeBinaryPlist(graph.finish());
    } finally {
      await host.release(coder);
    }
  }
  installRootArchiving(host, root);
  host.method(ARCHIVER, false, "initForWritingWithMutableData:", (self, args) =>
    initialize(self, args(Argument.First)),
  );
  host.method(ARCHIVER, false, "allowsKeyedCoding", () => 1);
  installKeyedValues(host, state);
  installUnkeyedValues(host, state);
  installArchiverOptions(host, known, state, globalNames);
  installCoderVersions(host, ARCHIVER);
  host.method(ARCHIVER, false, "finishEncoding", async (self) => {
    if (states.get(self)?.finished) return;
    const value = state(self);
    await notify(self, WILL_FINISH, [self]);
    const archive = value.graph.finish();
    host.replaceData(
      value.data,
      value.format === PropertyListFormat.XML
        ? encodeXmlPlist(archive)
        : encodeBinaryPlist(archive),
    );
    value.finished = true;
    await notify(self, DID_FINISH, [self]);
  });
  host.method(ARCHIVER, false, "dealloc", async (self) => {
    const value = states.get(self);
    states.delete(self);
    try {
      await host.release(value?.data ?? 0);
    } finally {
      host.destroy(self);
    }
  });
  /** Writes a subclass of a class with a layout of its own into the object being encoded. */
  return (coder: number, object: number, name: string): Promise<boolean> => {
    const { graph, contexts } = state(coder);
    return host.builtin(object, name, contexts.at(-1)?.fields ?? {}, graph);
  };
}
