import { bridge, type Bridge } from "./bridge";
import { allocatorDenied } from "./allocator";
import { Argument, type CoreFoundationFunction, type CoreFoundationHost } from "./types";

type Functions = Record<string, CoreFoundationFunction>;
/** CFURLError. */
const Failure = {
  Unknown: -10,
  UnknownScheme: -11,
  NotFound: -12,
  AccessViolation: -13,
  HostUnavailable: -14,
  ImproperArguments: -15,
  UnknownProperty: -16,
  PropertyUnavailable: -17,
} as const;
const FileProperty = {
  Contents: "kCFURLFileDirectoryContents",
  Exists: "kCFURLFileExists",
  Modified: "kCFURLFileLastModificationTime",
  Length: "kCFURLFileLength",
  Owner: "kCFURLFileOwnerID",
  Mode: "kCFURLFilePOSIXMode",
} as const;
const HTTP_PROPERTIES: readonly string[] = ["kCFURLHTTPStatusCode", "kCFURLHTTPStatusLine"];
const ATTRIBUTES: ReadonlyMap<string, string> = new Map([
  [FileProperty.Modified, "NSFileModificationDate"],
  [FileProperty.Length, "NSFileSize"],
  [FileProperty.Owner, "NSFileOwnerAccountID"],
  [FileProperty.Mode, "NSFilePosixPermissions"],
]);
const NETWORK_SCHEMES: readonly string[] = ["http", "https", "ftp", "ftps"];
const { First, Second, Third, Fourth, Fifth, Sixth } = Argument;

/** Files behind URLs, read and written through NSFileManager. */
class UrlFiles {
  readonly #tools: Bridge;
  constructor(private readonly host: CoreFoundationHost) {
    this.#tools = bridge(host);
  }

  async #manager(): Promise<number> {
    return this.#send(this.#tools.cls("NSFileManager"), "defaultManager");
  }
  async #send(self: number, selector: string, args: number[] = []): Promise<number> {
    return this.#tools.pointer(await this.host.send(self, selector, args));
  }
  async #text(value: string): Promise<number> {
    return this.host.foundation.property(value);
  }
  /** The path of a file URL, or why there is nothing to reach. */
  async path(url: number): Promise<{ path: number } | { failure: number }> {
    if (!url) return { failure: Failure.ImproperArguments };
    if (await this.host.send(url, "isFileURL")) return { path: await this.#send(url, "path") };
    const scheme = await this.#send(url, "scheme");
    const network = scheme !== 0 && NETWORK_SCHEMES.includes(this.host.text(scheme));
    return { failure: network ? Failure.HostUnavailable : Failure.UnknownScheme };
  }
  async exists(path: number): Promise<boolean> {
    return Boolean(await this.#send(await this.#manager(), "fileExistsAtPath:", [path]));
  }
  /** Why an existing or missing item cannot be used. */
  async refusal(path: number): Promise<number> {
    return (await this.exists(path)) ? Failure.AccessViolation : Failure.NotFound;
  }
  data(path: number): Promise<number> {
    return this.#send(this.#tools.cls("NSData"), "dataWithContentsOfFile:", [path]);
  }
  /** An autoreleased value for a file property, or 0 for one the file does not have. */
  async property(url: number, path: number, name: string): Promise<number> {
    const manager = await this.#manager();
    if (name === FileProperty.Exists) return this.host.foundation.property(await this.exists(path));
    if (name === FileProperty.Contents)
      return this.#send(
        manager,
        "contentsOfDirectoryAtURL:includingPropertiesForKeys:options:error:",
        [url, 0, 0, 0],
      );
    const key = ATTRIBUTES.get(name);
    const attributes =
      key && (await this.#send(manager, "attributesOfItemAtPath:error:", [path, 0]));
    return attributes ? this.#send(attributes, "objectForKey:", [await this.#text(key)]) : 0;
  }
  /** A retained dictionary with the properties of `names` the file has. */
  async properties(url: number, path: number, names: readonly string[]): Promise<number> {
    const result = await this.#send(this.#tools.cls("NSMutableDictionary"), "dictionary");
    for (const name of names) {
      const value = await this.property(url, path, name);
      if (value) await this.host.send(result, "setObject:forKey:", [value, await this.#text(name)]);
    }
    return this.host.retain(result);
  }
  async write(url: number, path: number, data: number): Promise<boolean> {
    if (/\/$/u.test(this.host.text(await this.#send(url, "absoluteString"))))
      return Boolean(
        await this.#send(
          await this.#manager(),
          "createDirectoryAtPath:withIntermediateDirectories:attributes:error:",
          [path, 0, 0, 0],
        ),
      );
    return Boolean(await this.#send(data, "writeToFile:atomically:", [path, 0]));
  }
  async setMode(path: number, mode: number): Promise<boolean> {
    const attributes = await this.#send(
      this.#tools.cls("NSDictionary"),
      "dictionaryWithObject:forKey:",
      [mode, await this.#text("NSFilePosixPermissions")],
    );
    return Boolean(
      await this.#send(await this.#manager(), "setAttributes:ofItemAtPath:error:", [
        attributes,
        path,
        0,
      ]),
    );
  }
  async remove(path: number): Promise<boolean> {
    return Boolean(await this.#send(await this.#manager(), "removeItemAtPath:error:", [path, 0]));
  }
  mode(properties: number): Promise<number> {
    return this.#text(FileProperty.Mode).then((key) =>
      this.#send(properties, "objectForKey:", [key]),
    );
  }
}

/** The functions CoreFoundation had for whole resources before the ones that report a CFError. */
export function urlAccessFunctions(host: CoreFoundationHost): Functions {
  const files = new UrlFiles(host);
  /** Writes the outcome and returns whether it was a success. */
  const finish = (output: number, failure = 0): number => {
    if (output) host.write(output, failure >>> 0);
    return Number(!failure);
  };
  const names = (list: number): readonly string[] =>
    list ? host.items(list).map(host.text) : Object.values(FileProperty);
  return {
    _CFURLCreateDataAndPropertiesFromResource: async (a) => {
      const url = a(Second),
        data = a(Third),
        properties = a(Fourth),
        output = a(Sixth);
      if (allocatorDenied(host, a(First))) return finish(output, Failure.Unknown);
      if (data) host.write(data, 0);
      if (properties) host.write(properties, 0);
      const found = await files.path(url);
      if ("failure" in found) return finish(output, found.failure);
      if (properties)
        host.write(properties, await files.properties(url, found.path, names(a(Fifth))));
      if (!data) return finish(output);
      const bytes = await files.data(found.path);
      if (!bytes) return finish(output, await files.refusal(found.path));
      host.write(data, host.retain(bytes));
      return finish(output);
    },
    _CFURLCreatePropertyFromResource: async (a) => {
      const name = a(Third) ? host.text(a(Third)) : "";
      const found = await files.path(a(Second));
      if ("failure" in found) {
        finish(a(Fourth), found.failure);
        return 0;
      }
      const value = await files.property(a(Second), found.path, name);
      const known =
        HTTP_PROPERTIES.includes(name) || Object.values<string>(FileProperty).includes(name);
      if (value) finish(a(Fourth));
      else finish(a(Fourth), known ? Failure.PropertyUnavailable : Failure.UnknownProperty);
      return value ? host.retain(value) : 0;
    },
    _CFURLWriteDataAndPropertiesToResource: async (a) => {
      const data = a(Second),
        properties = a(Third),
        output = a(Fourth);
      const found = await files.path(a(First));
      if ("failure" in found) return finish(output, found.failure);
      if (data && !(await files.write(a(First), found.path, data)))
        return finish(output, await files.refusal(found.path));
      const mode = properties ? await files.mode(properties) : 0;
      if (mode && !(await files.setMode(found.path, mode)))
        return finish(output, await files.refusal(found.path));
      return finish(output);
    },
    _CFURLDestroyResource: async (a) => {
      const found = await files.path(a(First));
      if ("failure" in found) return finish(a(Second), found.failure);
      if (await files.remove(found.path)) return finish(a(Second));
      return finish(a(Second), await files.refusal(found.path));
    },
    _CFCopyHomeDirectoryURL: () => home(host),
  };
}

/** The home directory of the app is the root of its file system. */
async function home(host: CoreFoundationHost): Promise<number> {
  const tools = bridge(host);
  return tools.copy(tools.cls("NSURL"), "fileURLWithPath:isDirectory:", [
    host.foundation.property("/"),
    0,
  ]);
}
