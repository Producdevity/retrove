import { WORD_BYTES } from "../abi/scalars";
import { GuestContext } from "../foundation/core-foundation/guest-context";
import type { RunLoopSources } from "../foundation/run-loop-sources";
import { Errno } from "../libc/bsd-errno";
import { Argument } from "../objc/host";
import type { CFNetworkHost } from "./host";
import { isLoopback, REACHABLE_LOCAL_DIRECT } from "./reachability";
import { addressName, isAddress, socketAddress } from "./socket-addresses";

const CLASS = "CFHost";
const LOCAL_NAME = "localhost";
/** CFHostInfoType. */
const Info = { Addresses: 0, Names: 1, Reachability: 2 } as const;
const POSIX_ERROR_DOMAIN = 1;
const ERROR_BYTES = 8;

type Arguments = (index: number) => number;
type Functions = Record<string, (args: Arguments) => unknown>;
interface HostRecord {
  /** The name or the numeric address it was made with. */
  readonly target: string;
  readonly named: boolean;
  /** What was found out, by CFHostInfoType. */
  readonly found: Map<number, number>;
  callback: number;
  context: GuestContext | undefined;
  source: number;
  /** The kinds of information the client is still to be told about. */
  readonly pending: number[];
}

/** CFHosts, of which only this device's own and numeric addresses can be resolved. */
class Hosts {
  readonly #records = new Map<number, HostRecord>();
  readonly #class: number;
  /** The errors clients are told, which stay the same while a callback on any thread reads one. */
  readonly #none: number;
  readonly #unreachable: number;
  constructor(
    private readonly host: CFNetworkHost,
    private readonly sources: RunLoopSources,
  ) {
    this.#class = host.hostClass(CLASS, "NSObject");
    this.#none = host.zero(ERROR_BYTES);
    this.#unreachable = host.zero(ERROR_BYTES);
    this.#writeError(this.#unreachable, false);
    host.method(CLASS, false, "dealloc", async (self) => {
      const record = this.#records.get(self);
      this.#records.delete(self);
      if (record) await this.#dispose(record);
      host.destroy(self);
    });
  }
  get(self: number): HostRecord | undefined {
    return this.#records.get(self);
  }
  create(target: string, named: boolean): number {
    const { host } = this;
    const self = host.alloc(this.#class);
    const found = new Map<number, number>();
    if (named) found.set(Info.Names, this.#strings([target]));
    else found.set(Info.Addresses, this.#addresses(target));
    const client = { callback: 0, context: undefined, source: 0, pending: [] };
    this.#records.set(self, { target, named, found, ...client });
    return self;
  }
  async copy(self: number): Promise<number> {
    const from = this.#records.get(self);
    if (!from) return 0;
    const result = this.create(from.target, from.named),
      found = this.#records.get(result)?.found;
    for (const [kind, value] of from.found) {
      const before = found?.get(kind);
      found?.set(kind, this.host.retain(value));
      if (before) await this.host.release(before);
    }
    return result;
  }
  async #dispose(record: HostRecord): Promise<void> {
    await this.setClient(record, 0, 0);
    for (const value of record.found.values()) await this.host.release(value);
  }
  #strings(values: readonly string[]): number {
    return this.host.ownedArray(values.map((value) => this.host.string(value)));
  }
  #data(bytes: Uint8Array): number {
    return this.host.autorelease(this.host.ownedData(bytes));
  }
  #addresses(target: string): number {
    const numeric = target === LOCAL_NAME ? "127.0.0.1" : target;
    return this.host.ownedArray([this.#data(socketAddress(numeric))]);
  }
  /** Finds out what can be known without a network. */
  #resolve(record: HostRecord, kind: number): boolean {
    const { target, found } = record;
    if (found.has(kind) && (kind === Info.Names) === record.named) return true;
    const local = isLoopback(target);
    if (kind === Info.Reachability) {
      const flags = Uint32Array.of(local ? REACHABLE_LOCAL_DIRECT : 0);
      if (!found.has(kind))
        found.set(kind, this.host.retain(this.#data(new Uint8Array(flags.buffer))));
      return true;
    }
    if (!local && !(kind === Info.Addresses && isAddress(target))) return false;
    if (!found.has(kind))
      found.set(
        kind,
        kind === Info.Addresses ? this.#addresses(target) : this.#strings([LOCAL_NAME]),
      );
    return true;
  }
  #writeError(output: number, resolved: boolean): void {
    if (!output) return;
    this.host.write(output, resolved ? 0 : POSIX_ERROR_DOMAIN);
    this.host.write(output + WORD_BYTES, resolved ? 0 : Errno.HostUnreachable);
  }
  /** Resolves at once, or for a host with a client starts to and tells the client later. */
  start(self: number, kind: number, error: number): number {
    const record = this.#records.get(self);
    if (!record) return 0;
    if (record.callback) {
      this.#writeError(error, true);
      if (record.pending.length) return 0;
      record.pending.push(kind);
      this.sources.signal(record.source);
      return 1;
    }
    const resolved = this.#resolve(record, kind);
    this.#writeError(error, resolved);
    return Number(resolved);
  }
  cancel(self: number, kind: number): void {
    const pending = this.#records.get(self)?.pending;
    const index = pending?.indexOf(kind) ?? -1;
    if (index >= 0) pending?.splice(index, 1);
  }
  async #deliver(self: number): Promise<void> {
    const record = this.#records.get(self),
      kind = record?.pending.shift();
    if (!record?.callback || kind === undefined) return;
    const error = this.#resolve(record, kind) ? this.#none : this.#unreachable;
    this.host.retain(self);
    try {
      const { callback, context } = record;
      await this.host.callGuest(callback, [self, kind, error, context?.info ?? 0]);
    } finally {
      await this.host.release(self);
    }
  }
  async setClient(record: HostRecord, callback: number, context: number): Promise<void> {
    const next = callback ? await GuestContext.copy(this.host, context) : undefined;
    const { context: before, source } = record;
    record.context = next;
    record.callback = callback;
    if (!callback) {
      record.pending.length = 0;
      record.source = 0;
    }
    await before?.release();
    if (callback || !source) return;
    await this.sources.invalidate(source);
    await this.host.release(source);
  }
  async schedule(self: number, loop: number, mode: number): Promise<void> {
    const record = this.#records.get(self);
    if (!record) return;
    record.source ||= this.sources.createHost(() => this.#deliver(self));
    await this.sources.add(loop, record.source, mode);
    if (record.pending.length) this.sources.signal(record.source);
  }
  async unschedule(self: number, loop: number, mode: number): Promise<void> {
    const source = this.#records.get(self)?.source;
    if (source) await this.sources.remove(loop, source, mode);
  }
}

export function hostFunctions(host: CFNetworkHost, sources: RunLoopSources): Functions {
  const hosts = new Hosts(host, sources);
  const { First, Second, Third } = Argument;
  const info =
    (kind: number) =>
    (a: Arguments): number => {
      const value = hosts.get(a(First))?.found.get(kind) ?? 0;
      if (a(Second)) host.writeBytes(a(Second), Uint8Array.of(Number(value !== 0)));
      return value;
    };
  return {
    _CFHostCreateWithName: (a) => (a(Second) ? hosts.create(host.text(a(Second)), true) : 0),
    _CFHostCreateWithAddress: (a) => {
      const name = a(Second) ? addressName(host.dataBytes(a(Second))) : undefined;
      return name === undefined ? 0 : hosts.create(name, false);
    },
    _CFHostCreateCopy: (a) => hosts.copy(a(Second)),
    _CFHostStartInfoResolution: (a) => hosts.start(a(First), a(Second), a(Third)),
    _CFHostCancelInfoResolution: (a) => hosts.cancel(a(First), a(Second)),
    _CFHostGetAddressing: info(Info.Addresses),
    _CFHostGetNames: info(Info.Names),
    _CFHostGetReachability: info(Info.Reachability),
    _CFHostSetClient: async (a) => {
      const record = hosts.get(a(First));
      if (record) await hosts.setClient(record, a(Second), a(Third));
      return Number(Boolean(record));
    },
    _CFHostScheduleWithRunLoop: (a) => hosts.schedule(a(First), a(Second), a(Third)),
    _CFHostUnscheduleFromRunLoop: (a) => hosts.unschedule(a(First), a(Second), a(Third)),
  };
}
