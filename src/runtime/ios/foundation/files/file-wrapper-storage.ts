import { Mode } from "../../libc/files/constants";
import { pointerResult } from "../../objc/runtime-types";
import { writeArchiveFile } from "../archives/file-writer";
import { archiveWriter } from "./data-files";
import { WRAPPER, WrapperKind, type FileWrappers } from "./file-wrappers";
import { removeTree } from "./tree";

const TRAILING_SLASHES = /\/+$/u;
const MODIFIED = "NSFileModificationDate";
const PERMISSIONS = "NSFilePosixPermissions";
/** Codes of NSCocoaErrorDomain. */
export const WrapperError = {
  NoSuchFile: 4,
  ReadUnknown: 256,
  ReadNoSuchFile: 260,
  ReadUnsupportedScheme: 262,
  WriteUnknown: 512,
  WriteInvalidFileName: 514,
  WriteUnsupportedScheme: 518,
} as const;
type Failure = (typeof WrapperError)[keyof typeof WrapperError];
export const lastName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** Moves file wrappers between memory and the guest's files. */
export class FileWrapperStorage {
  readonly #writer: ReturnType<typeof archiveWriter>;
  constructor(private readonly wrappers: FileWrappers) {
    this.#writer = archiveWriter(wrappers.files);
  }
  async path(url: number): Promise<string | undefined> {
    const { files } = this.wrappers;
    if (!url || !(await files.sendNumber(url, "isFileURL"))) return undefined;
    return files.host.text(await files.sendNumber(url, "path")).replace(TRAILING_SLASHES, "");
  }
  #mode(path: string): Promise<number> {
    const { files } = this.wrappers;
    return files.pathCall(path, (pointer) => files.stat(pointer, 0));
  }
  async #attributes(path: string): Promise<number> {
    const { host, manager } = this.wrappers.files;
    const own = manager ?? (await this.#manager());
    return pointerResult(
      await host.send(own, "attributesOfItemAtPath:error:", [host.string(path), 0]),
    );
  }
  async #manager(): Promise<number> {
    const { files } = this.wrappers;
    return pointerResult(await files.host.send(files.className("NSFileManager"), "defaultManager"));
  }
  /** Reads a file or a whole directory; children that are still there keep their wrappers. */
  async read(self: number, path: string): Promise<Failure | undefined> {
    const { wrappers } = this,
      { files } = wrappers,
      { host } = files;
    const mode = await this.#mode(path),
      wrapper = wrappers.get(self);
    if (!mode) return WrapperError.ReadNoSuchFile;
    const directory = files.isDirectory(mode);
    if (!directory && (mode & Mode.TypeMask) !== Mode.Regular) return WrapperError.ReadUnknown;
    const names = directory
      ? await files.pathCall(path, (pointer) => files.listNames(pointer))
      : [];
    const data = directory
      ? 0
      : pointerResult(
          await host.send(files.className("NSData"), "dataWithContentsOfFile:", [
            host.string(path),
          ]),
        );
    if (!names || (!directory && !data)) return WrapperError.ReadUnknown;
    const kept = new Map(wrapper.children);
    for (const child of kept.values()) host.retain(child);
    try {
      await wrappers.empty(self);
      wrapper.kind = directory ? WrapperKind.Directory : WrapperKind.Regular;
      wrapper.contents = data && host.retain(data);
      wrapper.attributes = await wrappers.hold(await this.#attributes(path));
      for (const name of names) {
        const failure = await this.#readChild(self, `${path}/${name}`, name, kept.get(name));
        if (failure) return failure;
      }
      return undefined;
    } finally {
      for (const child of kept.values()) await host.release(child);
    }
  }
  async #readChild(
    self: number,
    path: string,
    name: string,
    known: number | undefined,
  ): Promise<Failure | undefined> {
    const { wrappers } = this,
      { host } = wrappers.files;
    const child = known ?? host.alloc(wrappers.files.className(WRAPPER));
    if (known === undefined)
      Object.assign(wrappers.create(child, WrapperKind.Regular), {
        preferred: name,
        filename: name,
      });
    wrappers.put(self, name, child);
    if (known === undefined) await host.release(child);
    return this.read(child, path);
  }
  /** Writes next to the destination and then puts the result in its place. */
  async write(self: number, path: string): Promise<Failure | undefined> {
    const { files } = this.wrappers,
      parent = path.slice(0, path.lastIndexOf("/")) || "/";
    if (!files.isDirectory(await this.#mode(parent))) return WrapperError.NoSuchFile;
    const written = `${path}.${crypto.randomUUID()}`,
      replaced = `${path}.${crypto.randomUUID()}`;
    const failure = await this.#writeTree(self, written);
    if (failure) {
      await removeTree(files, written);
      return failure;
    }
    const existed = Boolean(await this.#mode(path));
    if (existed && !(await this.#rename(path, replaced))) {
      await removeTree(files, written);
      return WrapperError.WriteUnknown;
    }
    if (!(await this.#rename(written, path))) {
      if (existed) await this.#rename(replaced, path);
      await removeTree(files, written);
      return WrapperError.WriteUnknown;
    }
    if (existed) await removeTree(files, replaced);
    return undefined;
  }
  async #rename(from: string, to: string): Promise<boolean> {
    return (await this.#writer.rename(from, to)) === 0;
  }
  async #writeTree(self: number, path: string): Promise<Failure | undefined> {
    const { files } = this.wrappers,
      { host } = files,
      { kind, children, contents } = this.wrappers.get(self);
    if (kind === WrapperKind.Directory) {
      const made = await files.pathCall(path, (pointer) =>
        files.invoke("_mkdir", pointer, Mode.DirectoryDefault),
      );
      if (made !== 0) return WrapperError.WriteUnknown;
      for (const [name, child] of children) {
        if (!name || name.includes("/")) return WrapperError.WriteInvalidFileName;
        const failure = await this.#writeTree(child, `${path}/${name}`);
        if (failure) return failure;
      }
    } else if (kind === WrapperKind.Regular) {
      const size = await files.sendNumber(contents, "length");
      const bytes = size
        ? host.cpu.read(await files.sendNumber(contents, "bytes"), size)
        : new Uint8Array(0);
      if (!(await writeArchiveFile(this.#writer, path, bytes))) return WrapperError.WriteUnknown;
    } else return WrapperError.WriteUnknown; // The guest filesystem has no symbolic links.
    return this.#restorePermissions(self, path);
  }
  async #restorePermissions(self: number, path: string): Promise<Failure | undefined> {
    const { files } = this.wrappers,
      { host } = files,
      { attributes } = this.wrappers.get(self);
    const value = attributes && (await this.#attribute(attributes, PERMISSIONS));
    if (!value) return undefined;
    const permissions = await files.sendNumber(value, "unsignedIntValue");
    return (await host.sys.setMetadata(path, { permissions }))
      ? WrapperError.WriteUnknown
      : undefined;
  }
  #attribute(dictionary: number, name: string): Promise<number> {
    const { files } = this.wrappers;
    return files.sendNumber(dictionary, "objectForKey:", [files.host.string(name)]);
  }
  /** Tells every wrapper below a directory the name it was written under. */
  async updateNames(self: number): Promise<void> {
    for (const [name, child] of this.wrappers.get(self).children) {
      await this.wrappers.rename(child, name);
      await this.updateNames(child);
    }
  }
  /** Whether the files have the same tree and modification dates as the wrapper; contents are not read. */
  async matches(self: number, path: string): Promise<boolean> {
    const { files } = this.wrappers,
      { kind, children, attributes } = this.wrappers.get(self);
    const mode = await this.#mode(path);
    if (!mode || kind === WrapperKind.Link) return false;
    if (files.isDirectory(mode) !== (kind === WrapperKind.Directory)) return false;
    if (kind === WrapperKind.Regular) {
      const date = attributes && (await this.#attribute(attributes, MODIFIED));
      if (!date) return false;
      const current = await this.#attribute(await this.#attributes(path), MODIFIED);
      return Boolean(await files.sendNumber(date, "isEqual:", [current]));
    }
    const names = (await files.pathCall(path, (pointer) => files.listNames(pointer))) ?? [];
    if (names.length !== children.size) return false;
    for (const name of names) {
      const child = children.get(name);
      if (child === undefined || !(await this.matches(child, `${path}/${name}`))) return false;
    }
    return true;
  }
}
