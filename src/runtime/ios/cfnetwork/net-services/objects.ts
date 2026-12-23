import { WORD_BYTES } from "../../abi/scalars";
import type { RunLoopSources } from "../../foundation/run-loop-sources";
import type { CFNetworkHost } from "../host";
import { NET_SERVICES_ERROR_DOMAIN } from "../symbols";

/** CFNetServicesError values from CFNetServices.h. */
export const NetServicesError = { InProgress: -72003, Invalid: -72006 } as const;
/** kDNSServiceErr_ServiceNotRunning: no mDNSResponder exists in the browser. */
export const NO_DAEMON = -65563;
export type NetKind = "service" | "browser" | "monitor";
/** Word offsets in CFNetServiceClientContext. */
const Client = { Info: 1, Retain: 2, Release: 3 } as const;
/** CFStreamError: domain word, then error word. */
const ErrorField = { Domain: 0, Code: 1 } as const;
const ERROR_BYTES = 8;
const NO_CLIENT = { callback: 0, info: 0, releaseInfo: 0 };
const CLASS_NAMES: readonly (readonly [NetKind, string])[] = [
  ["service", "__CFNetService"],
  ["browser", "__CFNetServiceBrowser"],
  ["monitor", "__CFNetServiceMonitor"],
];

export interface ServiceFields {
  readonly domain: number;
  readonly type: number;
  readonly name: number;
  readonly port: number;
  txt: number;
}
export interface NetEntry {
  readonly kind: NetKind;
  readonly source: number;
  readonly scheduled: Map<string, readonly [number, number]>;
  /** References released with the object; a monitor holds its service first. */
  readonly owned: number[];
  readonly service: ServiceFields | undefined;
  callback: number;
  info: number;
  releaseInfo: number;
  active: boolean;
  invalid: boolean;
  pending: number | undefined;
  recordType: number;
}

/** CFNetService, CFNetServiceBrowser and CFNetServiceMonitor objects over a network without Bonjour. */
export class NetObjects {
  private readonly entries = new Map<number, NetEntry>();
  private readonly classes = new Map<NetKind, number>();
  private readonly error: number;
  constructor(
    private readonly host: CFNetworkHost,
    private readonly sources: RunLoopSources,
  ) {
    this.error = host.zero(ERROR_BYTES);
    for (const [kind, name] of CLASS_NAMES) {
      this.classes.set(kind, host.hostClass(name, "NSObject"));
      host.method(name, false, "dealloc", async (self) => {
        const entry = this.entries.get(self);
        this.entries.delete(self);
        if (entry) await this.dispose(entry);
        host.destroy(self);
      });
    }
  }
  /** Takes ownership of the `owned` references; the caller owns the returned object. */
  create(kind: NetKind, owned: readonly number[], service?: ServiceFields): number {
    const pointer = this.host.alloc(this.classes.get(kind) ?? 0);
    this.entries.set(pointer, {
      kind,
      service,
      owned: [...owned],
      source: this.sources.createHost(() => this.deliver(pointer)),
      scheduled: new Map(),
      callback: 0,
      info: 0,
      releaseInfo: 0,
      active: false,
      invalid: false,
      pending: undefined,
      recordType: 0,
    });
    return pointer;
  }
  get(pointer: number): NetEntry | undefined {
    return this.entries.get(pointer);
  }
  service(pointer: number): ServiceFields | undefined {
    return this.entries.get(pointer)?.service;
  }
  private async dispose(entry: NetEntry): Promise<void> {
    await this.sources.invalidate(entry.source);
    await this.host.release(entry.source);
    await this.replaceClient(entry);
    for (const value of entry.owned) await this.host.release(value);
    if (entry.service?.txt) await this.host.release(entry.service.txt);
  }
  /** Sets the client at once, and only then releases the info of the one before. */
  private async replaceClient(
    entry: NetEntry,
    client: Pick<NetEntry, "callback" | "info" | "releaseInfo"> = NO_CLIENT,
  ): Promise<void> {
    const { info, releaseInfo } = entry;
    Object.assign(entry, client);
    if (releaseInfo && info) await this.host.callGuest(releaseInfo, [info]);
  }
  async setClient(pointer: number, callback: number, context: number): Promise<void> {
    const entry = this.entries.get(pointer);
    if (!entry) return;
    if (!callback || !context) {
      this.cancel(pointer);
      return this.replaceClient(entry);
    }
    const word = (index: number): number => this.host.read(context + index * WORD_BYTES);
    const [retain, given, releaseInfo] = [Client.Retain, Client.Info, Client.Release].map(word);
    const info = retain ? await this.host.callGuest(retain, [given ?? 0]) : given;
    this.cancel(pointer);
    await this.replaceClient(entry, { callback, info: info ?? 0, releaseInfo: releaseInfo ?? 0 });
  }
  async schedule(pointer: number, loop: number, mode: number): Promise<void> {
    const entry = this.entries.get(pointer);
    if (!entry || entry.invalid) return;
    entry.scheduled.set(`${loop}:${this.host.text(mode)}`, [loop, mode]);
    await this.sources.add(loop, entry.source, mode);
  }
  async unschedule(pointer: number, loop: number, mode: number): Promise<void> {
    const entry = this.entries.get(pointer);
    if (!entry) return;
    entry.scheduled.delete(`${loop}:${this.host.text(mode)}`);
    await this.sources.remove(loop, entry.source, mode);
  }
  /** Fills a CFStreamError the caller supplied, when it supplied one. */
  private fill(destination: number, code: number): void {
    if (!destination) return;
    this.host.write(destination + ErrorField.Domain * WORD_BYTES, NET_SERVICES_ERROR_DOMAIN);
    this.host.write(destination + ErrorField.Code * WORD_BYTES, code >>> 0);
  }
  /**
   * Starts an operation. Without a scheduled client it is synchronous and returns the failure;
   * with one it returns success and the failure arrives through the callback.
   */
  begin(pointer: number, errorOut: number, code: number): number {
    const entry = this.entries.get(pointer);
    if (!entry) return 0;
    if (entry.invalid || entry.active) {
      this.fill(errorOut, entry.invalid ? NetServicesError.Invalid : NetServicesError.InProgress);
      return 0;
    }
    if (!entry.callback || !entry.scheduled.size) {
      this.fill(errorOut, code);
      return 0;
    }
    entry.active = true;
    this.post(entry, code);
    return 1;
  }
  private post(entry: NetEntry, code: number): void {
    entry.pending = code;
    this.sources.signal(entry.source);
  }
  cancel(pointer: number): void {
    const entry = this.entries.get(pointer);
    if (!entry) return;
    entry.active = false;
    entry.pending = undefined;
  }
  /** Stops an operation; a non-zero error from the caller is reported to the client. */
  stop(pointer: number, errorOut: number): void {
    const entry = this.entries.get(pointer),
      code = errorOut ? this.host.read(errorOut + ErrorField.Code * WORD_BYTES) | 0 : 0;
    if (entry?.active && code) this.post(entry, code);
    else this.cancel(pointer);
  }
  async invalidate(pointer: number): Promise<void> {
    const entry = this.entries.get(pointer);
    if (!entry || entry.invalid) return;
    this.cancel(pointer);
    entry.invalid = true;
    await this.replaceClient(entry);
    for (const [loop, mode] of [...entry.scheduled.values()])
      await this.unschedule(pointer, loop, mode);
  }
  private async deliver(pointer: number): Promise<void> {
    const entry = this.entries.get(pointer);
    if (!entry || entry.pending === undefined) return;
    const code = entry.pending;
    entry.pending = undefined;
    entry.active = false;
    if (!entry.callback) return;
    this.fill(this.error, code);
    const failure = this.error;
    const args: Record<NetKind, number[]> = {
      service: [pointer, failure, entry.info],
      browser: [pointer, 0, 0, failure, entry.info],
      monitor: [pointer, entry.owned[0] ?? 0, entry.recordType, 0, failure, entry.info],
    };
    this.host.retain(pointer);
    try {
      await this.host.callGuest(entry.callback, args[entry.kind]);
    } finally {
      await this.host.release(pointer);
    }
  }
}
