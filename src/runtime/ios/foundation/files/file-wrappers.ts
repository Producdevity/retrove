import type { HostResult } from "../../objc/host";
import { pointerResult } from "../../objc/runtime-types";
import type { HostFiles } from "./host-files";

export const WRAPPER = "NSFileWrapper";
export const WrapperKind = {
  Directory: "directory",
  Regular: "regular",
  Link: "link",
} as const;
export type WrapperKind = (typeof WrapperKind)[keyof typeof WrapperKind];
const FILE_TYPE = "NSFileType";
const FILE_TYPES: Record<WrapperKind, string> = {
  directory: "NSFileTypeDirectory",
  regular: "NSFileTypeRegular",
  link: "NSFileTypeSymbolicLink",
};

/** A node of a file package in memory. Pointers are references the wrapper owns. */
export interface FileWrapper {
  kind: WrapperKind;
  preferred: string | undefined;
  filename: string | undefined;
  attributes: number;
  /** NSData of a regular file, or the NSURL a link leads to. */
  contents: number;
  /** Children by the unique name each has here. */
  readonly children: Map<string, number>;
  /** Directories this wrapper is in, not retained. */
  readonly parents: Set<number>;
}

export class FileWrappers {
  readonly #wrappers = new Map<number, FileWrapper>();
  constructor(readonly files: HostFiles) {}

  get(self: number): FileWrapper {
    const wrapper = this.#wrappers.get(self);
    if (!wrapper) throw new Error("The NSFileWrapper was not initialized");
    return wrapper;
  }
  create(self: number, kind: WrapperKind, contents = 0): FileWrapper {
    const wrapper: FileWrapper = {
      kind,
      preferred: undefined,
      filename: undefined,
      attributes: 0,
      contents,
      children: new Map(),
      parents: new Set(),
    };
    this.#wrappers.set(self, wrapper);
    return wrapper;
  }
  async dispose(self: number): Promise<void> {
    if (this.#wrappers.has(self)) await this.empty(self);
    this.#wrappers.delete(self);
  }
  /** Lets go of what the wrapper holds, apart from its names. */
  async empty(self: number): Promise<void> {
    const { host } = this.files,
      wrapper = this.get(self);
    for (const name of [...wrapper.children.keys()]) await this.remove(self, name);
    for (const held of [wrapper.contents, wrapper.attributes]) if (held) await host.release(held);
    wrapper.contents = 0;
    wrapper.attributes = 0;
  }
  put(self: number, name: string, child: number): void {
    this.get(self).children.set(name, this.files.host.retain(child));
    this.get(child).parents.add(self);
  }
  async remove(self: number, name: string): Promise<void> {
    const { children } = this.get(self),
      child = children.get(name);
    if (child === undefined) return;
    children.delete(name);
    if (![...children.values()].includes(child)) this.get(child).parents.delete(self);
    await this.files.host.release(child);
  }
  /** Adds a child under its preferred name, or one made from it when that is taken. */
  add(self: number, child: number, preferred: string): string {
    const { children } = this.get(self);
    let name = preferred;
    for (let count = 1; children.has(name); count++) name = `${count}__#$!@%!#__${preferred}`;
    this.put(self, name, child);
    return name;
  }
  nameOf(self: number, child: number): string | undefined {
    return [...this.get(self).children].find(([, held]) => held === child)?.[0];
  }
  async hold(value: number): Promise<number> {
    return value && pointerResult(await this.files.host.send(value, "copy"));
  }
  /** The file attributes, which for a wrapper that was never read are only its type. */
  attributes(self: number): number {
    const { kind, attributes } = this.get(self);
    return attributes || this.files.host.property({ [FILE_TYPE]: FILE_TYPES[kind] });
  }
  rename(child: number, name: string): Promise<HostResult> {
    const { host } = this.files;
    return host.send(child, "setFilename:", [host.string(name)]);
  }
}
