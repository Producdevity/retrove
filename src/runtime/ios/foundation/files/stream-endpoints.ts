import { Open, Whence } from "../../libc/files/constants";
import { DataField } from "../data";
import { StreamProperty } from "../foundation-symbols";
import type { HostFiles } from "./host-files";
import type { Sink } from "./stream-sinks";

const CLOSED = -1;
const WORD_BITS = 32;
const FILE_PERMISSIONS = 0o644;
const APPEND = Open.WriteOnly | Open.Create | Open.Append;
/** Error numbers streams report. */
export const StreamErrno = { OutOfMemory: 12, BrokenPipe: 32, NetworkUnreachable: 51 } as const;

/** What a stream reads from or writes to. */
export interface StreamEndpoint {
  /** Zero, or the error number that kept it closed. */
  open(): Promise<number>;
  close(): Promise<void>;
  /** The number of bytes moved between the endpoint and guest memory, or a negative error number. */
  transfer(buffer: number, length: number): Promise<number>;
  /** Whether a transfer has bytes or room; without them it has to wait. */
  ready(): boolean;
  /** Whether no more bytes are to come. */
  ended(): boolean;
  /** The next unread bytes where they already are in memory, which count as read. */
  lend?(limit: number): { readonly address: number; readonly length: number } | undefined;
  /** An autoreleased value, or 0 for a property it does not have. */
  property(name: string): Promise<number>;
  setProperty(name: string, value: number): Promise<boolean>;
  /** Reports each change that may make it ready. */
  watch?(changed: () => void): void;
  dispose(): Promise<void>;
}

/** A file, opened with the stream. */
export class FileEndpoint implements StreamEndpoint {
  #descriptor = CLOSED;
  constructor(
    private readonly files: HostFiles,
    private readonly path: number,
    private flags: number,
  ) {
    files.host.retain(path);
  }
  async open(): Promise<number> {
    const path = this.files.host.utf8(this.path);
    this.#descriptor = await this.files.invoke("_open", path, this.flags, FILE_PERMISSIONS);
    return this.#descriptor < 0 ? this.files.errno() : 0;
  }
  async close(): Promise<void> {
    if (this.#descriptor >= 0) await this.files.invoke("_close", this.#descriptor);
    this.#descriptor = CLOSED;
  }
  async transfer(buffer: number, length: number): Promise<number> {
    const call = this.flags & Open.WriteOnly ? "_write" : "_read";
    const count = await this.files.invoke(call, this.#descriptor, buffer, length);
    return count < 0 ? -this.files.errno() : count;
  }
  ready(): boolean {
    return true;
  }
  ended(): boolean {
    return false;
  }
  async property(name: string): Promise<number> {
    if (name !== StreamProperty.FileOffset || this.#descriptor < 0) return 0;
    const offset = await this.files.invoke("_lseek", this.#descriptor, 0, 0, Whence.Current);
    return offset < 0 ? 0 : this.files.host.property(offset);
  }
  async setProperty(name: string, value: number): Promise<boolean> {
    if (!value) return false;
    if (name === StreamProperty.AppendToFile) return this.#append(value);
    if (name !== StreamProperty.FileOffset || this.#descriptor < 0) return false;
    const offset = await this.files.host.send(value, "longLongValue");
    if (typeof offset !== "bigint" || offset < BigInt(0)) return false;
    const low = Number(BigInt.asUintN(WORD_BITS, offset)),
      high = Number(offset >> BigInt(WORD_BITS));
    return (await this.files.invoke("_lseek", this.#descriptor, low, high, Whence.Set)) >= 0;
  }
  /** Keeps what a file holds; this has to be decided before it is opened. */
  async #append(value: number): Promise<boolean> {
    if (this.#descriptor >= 0 || !(this.flags & Open.WriteOnly)) return false;
    if (await this.files.host.send(value, "boolValue")) this.flags = APPEND;
    return true;
  }
  dispose(): Promise<void> {
    return this.files.host.release(this.path);
  }
}

/** An endpoint in memory, which opens at once and has no properties. */
export abstract class MemoryEndpoint implements StreamEndpoint {
  open(): Promise<number> {
    return Promise.resolve(0);
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
  abstract transfer(buffer: number, length: number): Promise<number>;
  ready(): boolean {
    return true;
  }
  ended(): boolean {
    return false;
  }
  property(_name: string): Promise<number> {
    return Promise.resolve(0);
  }
  setProperty(_name: string, _value: number): Promise<boolean> {
    return Promise.resolve(false);
  }
  dispose(): Promise<void> {
    return Promise.resolve();
  }
}

/** The bytes of an NSData. */
export class DataEndpoint extends MemoryEndpoint {
  #offset = 0;
  constructor(
    private readonly files: HostFiles,
    private readonly data: number,
  ) {
    super();
    files.host.retain(data);
  }
  get #left(): number {
    return this.files.host.read(this.data + DataField.Length) - this.#offset;
  }
  override ready(): boolean {
    return this.#left > 0;
  }
  override ended(): boolean {
    return !this.ready();
  }
  lend(limit: number): { address: number; length: number } {
    const { read } = this.files.host;
    const length = Math.min(limit, this.#left),
      address = read(this.data + DataField.Bytes) + this.#offset;
    this.#offset += length;
    return { address, length };
  }
  async transfer(buffer: number, length: number): Promise<number> {
    const { cpu } = this.files.host;
    const lent = this.lend(length);
    if (lent.length > 0) cpu.write(buffer, cpu.read(lent.address, lent.length).slice());
    return lent.length;
  }
  override dispose(): Promise<void> {
    return this.files.host.release(this.data);
  }
}

/** Memory that takes what is written. */
export class SinkEndpoint extends MemoryEndpoint {
  constructor(
    private readonly files: HostFiles,
    private readonly sink: Sink,
  ) {
    super();
  }
  async transfer(buffer: number, length: number): Promise<number> {
    const bytes = this.files.host.cpu.read(buffer, length).slice();
    return this.sink.write(bytes) ? length : -StreamErrno.OutOfMemory;
  }
  override ready(): boolean {
    return !this.sink.full;
  }
  /** A snapshot of the bytes a memory stream holds. */
  override async property(name: string): Promise<number> {
    const { host } = this.files;
    const bytes = name === StreamProperty.DataWritten ? this.sink.contents() : undefined;
    if (!bytes) return 0;
    const pointer = host.heap.alloc(Math.max(1, bytes.length));
    try {
      host.cpu.write(pointer, bytes);
      return host.autorelease(host.dataFrom(pointer, bytes.length));
    } finally {
      host.heap.free(pointer);
    }
  }
}

/** A server that cannot be reached, as on a phone without a network. It keeps every property. */
export class NetworkEndpoint extends MemoryEndpoint {
  readonly #properties = new Map<string, number>();
  constructor(private readonly files: HostFiles) {
    super();
  }
  override open(): Promise<number> {
    return Promise.resolve(StreamErrno.NetworkUnreachable);
  }
  transfer(): Promise<number> {
    return Promise.resolve(-StreamErrno.NetworkUnreachable);
  }
  override ready(): boolean {
    return false;
  }
  override async property(name: string): Promise<number> {
    const value = this.#properties.get(name);
    return value ? this.files.host.autorelease(this.files.host.retain(value)) : 0;
  }
  override async setProperty(name: string, value: number): Promise<boolean> {
    const old = this.#properties.get(name);
    if (value) this.#properties.set(name, this.files.host.retain(value));
    else this.#properties.delete(name);
    if (old) await this.files.host.release(old);
    return true;
  }
  override async dispose(): Promise<void> {
    for (const value of this.#properties.values()) await this.files.host.release(value);
  }
}
