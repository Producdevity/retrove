import type { FoundationHost } from "../../objc/host";
import { encodeBinaryPlist } from "../archives/plist-writer";
import { dictionaryValue } from "../property-lists";

interface PropertyFileHost extends Pick<FoundationHost, "method" | "autorelease" | "destroy"> {
  contents(path: number): Promise<Uint8Array | undefined>;
  parse(bytes: Uint8Array): unknown;
  property(value: unknown): number;
  /** The property list an object holds; throws when it holds anything else. */
  plist(pointer: number): unknown;
  writeFile(path: number, bytes: Uint8Array): Promise<boolean>;
  send(pointer: number, selector: string, args: number[]): Promise<number>;
}
interface Collection {
  readonly className: string;
  readonly factory: string;
  readonly copy: string;
  readonly matches: (value: unknown) => boolean;
}
const COLLECTIONS: readonly Collection[] = [
  {
    className: "NSDictionary",
    factory: "dictionary",
    copy: "WithDictionary:",
    matches: dictionaryValue,
  },
  { className: "NSArray", factory: "array", copy: "WithArray:", matches: Array.isArray },
];
async function filePath(host: PropertyFileHost, url: number): Promise<number> {
  return url && (await host.send(url, "isFileURL", [])) ? host.send(url, "path", []) : 0;
}
async function readCollection(
  host: PropertyFileHost,
  collection: Collection,
  path: number,
): Promise<number> {
  const bytes = path ? await host.contents(path) : undefined;
  if (!bytes) return 0;
  let parsed: unknown;
  try {
    parsed = host.parse(bytes);
  } catch {
    return 0;
  }
  return collection.matches(parsed) ? host.property(parsed) : 0;
}
function containsNull(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (Array.isArray(value)) return value.some(containsNull);
  return dictionaryValue(value) && Object.values(value).some(containsNull);
}
/** Undefined when the collection holds something a property list cannot, such as NSNull. */
function encodeCollection(host: PropertyFileHost, pointer: number): Uint8Array | undefined {
  try {
    const value = host.plist(pointer);
    return containsNull(value) ? undefined : encodeBinaryPlist(value);
  } catch {
    return undefined;
  }
}
export function installPropertyListFiles(host: PropertyFileHost): void {
  const write = async (self: number, path: number): Promise<number> => {
    const bytes = path ? encodeCollection(host, self) : undefined;
    return Number(!!bytes && (await host.writeFile(path, bytes)));
  };
  for (const collection of COLLECTIONS) {
    const { className } = collection;
    for (const [source, toPath] of [
      ["File:", (pointer: number) => Promise.resolve(pointer)],
      ["URL:", (pointer: number) => filePath(host, pointer)],
    ] as const) {
      for (const factory of [false, true]) {
        const prefix = factory ? collection.factory : "init";
        const selector = prefix + "WithContentsOf" + source;
        host.method(className, factory, selector, async (receiver, args) => {
          const value = await readCollection(host, collection, await toPath(args(0)));
          if (value) return host.send(receiver, prefix + collection.copy, [value]);
          if (!factory) host.destroy(receiver);
          return 0;
        });
      }
      host.method(className, false, `writeTo${source}atomically:`, async (self, args) =>
        write(self, await toPath(args(0))),
      );
    }
  }
}
