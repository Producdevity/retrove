import type { Eventually } from "../libc/files/eventually";
import { Argument } from "../objc/host";
import type { FoundationHost } from "../objc/host";
import { RunLoopMode } from "./ports";
import { endsLoad, type LoadEvent, type Post, type Transfer } from "./url-protocol/events";

/** What an idle turn finds, without an array of its own. */
const NONE: readonly never[] = [];
const CONNECTION_CLASS = "NSURLConnection";
interface ConnectionHost extends Pick<
  FoundationHost,
  "method" | "alloc" | "destroy" | "autorelease" | "retain" | "release" | "text"
> {
  supported(request: number): Promise<boolean>;
  currentLoop(): number;
  open(request: number, post: Post): Promise<Transfer>;
  notify(delegate: number, selector: string, args: number[]): Promise<void>;
  /** Asks the delegate about a redirect: the request to follow, or 0. */
  redirected(
    connection: number,
    delegate: number,
    request: number,
    response: number,
  ): Promise<number>;
  challenged(connection: number, delegate: number, event: LoadEvent): Promise<void>;
}
interface Connection {
  readonly original: number;
  request: number;
  delegate: number;
  started: boolean;
  pending: boolean;
  cancelled: boolean;
  delivering: boolean;
  held: boolean;
  schedules: Map<number, Set<string>>;
  /** Undefined until the load begins, and again when a redirect starts another. */
  transfer: Transfer | undefined;
  readonly events: LoadEvent[];
}
class URLConnections {
  private readonly connections = new Map<number, Connection>();
  constructor(private readonly host: ConnectionHost) {}
  async create(
    self: number,
    request: number,
    delegate: number,
    immediate: boolean,
  ): Promise<number> {
    if (!(await this.host.supported(request))) {
      this.host.destroy(self);
      return 0;
    }
    this.connections.set(self, {
      original: this.host.retain(request),
      request: this.host.retain(request),
      delegate: this.host.retain(delegate),
      started: false,
      pending: false,
      cancelled: false,
      delivering: false,
      held: false,
      schedules: new Map(),
      transfer: undefined,
      events: [],
    });
    if (immediate) this.start(self);
    return self;
  }
  start(self: number): void {
    const connection = this.connections.get(self);
    if (!connection || connection.started || connection.cancelled) return;
    connection.started = true;
    connection.pending = true;
    this.host.retain(self);
    connection.held = true;
    if (!connection.schedules.size)
      this.schedule(self, this.host.currentLoop(), RunLoopMode.Default);
  }
  schedule(self: number, loop: number, mode: string): void {
    const connection = this.connections.get(self);
    if (!connection || !loop) return;
    let modes = connection.schedules.get(loop);
    if (!modes) {
      modes = new Set();
      connection.schedules.set(loop, modes);
    }
    modes.add(mode);
  }
  unschedule(self: number, loop: number, mode: string): void {
    const schedules = this.connections.get(self)?.schedules,
      modes = schedules?.get(loop);
    modes?.delete(mode);
    if (modes?.size === 0) schedules?.delete(loop);
  }
  private matches(connection: Connection, loop: number, mode: string): boolean {
    const modes = connection.schedules.get(loop);
    return Boolean(
      modes?.has(mode) || (mode === RunLoopMode.Default && modes?.has(RunLoopMode.Common)),
    );
  }
  async cancel(self: number): Promise<void> {
    const connection = this.connections.get(self);
    if (!connection) return;
    connection.cancelled = true;
    connection.pending = false;
    await this.finish(self, connection);
  }
  private async finish(self: number, connection: Connection): Promise<void> {
    if (connection.delivering) return;
    await connection.transfer?.stop();
    for (const event of connection.events.splice(0)) await this.discard(event);
    if (connection.held) {
      connection.held = false;
      await this.host.release(self);
    }
  }
  async destroy(self: number): Promise<void> {
    const connection = this.connections.get(self);
    this.connections.delete(self);
    if (connection) {
      await this.host.release(connection.original);
      await this.host.release(connection.request);
      await this.host.release(connection.delegate);
    }
    this.host.destroy(self);
  }
  private async discard(event: LoadEvent): Promise<void> {
    for (const object of event.objects) await this.host.release(object);
  }
  private async receive(self: number, connection: Connection, event: LoadEvent): Promise<void> {
    const { delegate } = connection,
      [first = 0, second = 0] = event.objects;
    const notify = (selector: string, ...args: number[]) =>
      this.host.notify(delegate, selector, [self, ...args]);
    if (endsLoad(event.kind)) connection.pending = false;
    switch (event.kind) {
      case "response":
        return notify("connection:didReceiveResponse:", first);
      case "data":
        return notify("connection:didReceiveData:", first);
      case "finish":
        return notify("connectionDidFinishLoading:");
      case "error":
        return notify("connection:didFailWithError:", first);
      case "redirect":
        return this.redirect(self, connection, first, second);
      default:
        return this.host.challenged(self, delegate, event);
    }
  }
  private async redirect(
    self: number,
    connection: Connection,
    request: number,
    response: number,
  ): Promise<void> {
    await connection.transfer?.stop();
    // A protocol often fails its own load once it has reported a redirect.
    for (const event of connection.events.splice(0)) await this.discard(event);
    const next = await this.host.redirected(self, connection.delegate, request, response);
    if (connection.cancelled) return;
    if (!next) {
      const kept = response && this.host.retain(response);
      connection.events.push(
        { kind: "response", objects: [kept] },
        { kind: "finish", objects: [] },
      );
      return;
    }
    const old = connection.request;
    connection.request = this.host.retain(next);
    connection.transfer = undefined;
    await this.host.release(old);
  }
  request(self: number, which: "original" | "request"): number {
    return this.connections.get(self)?.[which] ?? 0;
  }
  /** The connections that exist now, for a nested load to leave alone. */
  known(): ReadonlySet<number> {
    return new Set(this.connections.keys());
  }
  pump(loop: number, mode: string, except?: ReadonlySet<number>): Eventually<boolean> {
    return this.ready(loop, mode) && this.pumpAll(loop, mode, except);
  }
  private async pumpAll(
    loop: number,
    mode: string,
    except: ReadonlySet<number> | undefined,
  ): Promise<boolean> {
    let handled = false;
    for (const [self, connection] of [...this.connections]) {
      if (except?.has(self)) continue;
      if (!connection.pending || connection.delivering || !this.matches(connection, loop, mode))
        continue;
      connection.delivering = true;
      try {
        if (await this.deliver(self, connection, () => this.matches(connection, loop, mode)))
          handled = true;
      } catch (error) {
        connection.pending = false;
        throw error;
      } finally {
        connection.delivering = false;
        if (!connection.pending) await this.finish(self, connection);
      }
    }
    return handled;
  }
  private async deliver(
    self: number,
    connection: Connection,
    scheduled: () => boolean,
  ): Promise<boolean> {
    let handled = false;
    while (connection.pending && !connection.cancelled && scheduled()) {
      connection.transfer ??= await this.host.open(connection.request, (event) =>
        connection.events.push(event),
      );
      // The app's NSURLProtocol starts the load, and another thread may cancel it meanwhile.
      const event = connection.cancelled ? undefined : connection.events.shift();
      if (!event) break;
      handled = true;
      try {
        await this.receive(self, connection, event);
      } finally {
        await this.discard(event);
      }
    }
    return handled;
  }
  private scheduled(loop: number, mode: string): readonly Connection[] {
    if (!this.connections.size) return NONE;
    return [...this.connections.values()].filter(
      (connection) =>
        connection.pending && !connection.delivering && this.matches(connection, loop, mode),
    );
  }
  waiting(loop: number, mode: string): boolean {
    return this.scheduled(loop, mode).length > 0;
  }
  ready(loop: number, mode: string): boolean {
    return this.scheduled(loop, mode).some(
      (connection) => !connection.transfer || connection.events.length > 0,
    );
  }
  pending(): number {
    return [...this.connections.values()].filter((c) => c.pending).length;
  }
}
export function installURLConnections(host: ConnectionHost): URLConnections {
  const connections = new URLConnections(host);
  host.method(CONNECTION_CLASS, true, "canHandleRequest:", async (_, args) =>
    Number(await host.supported(args(0))),
  );
  host.method(CONNECTION_CLASS, true, "connectionWithRequest:delegate:", async (cls, args) =>
    host.autorelease(await connections.create(host.alloc(cls), args(0), args(1), true)),
  );
  for (const immediate of [true, false]) {
    const selector = "initWithRequest:delegate:" + (immediate ? "" : "startImmediately:");
    host.method(CONNECTION_CLASS, false, selector, (self, args) =>
      connections.create(self, args(0), args(1), immediate || Boolean(args(Argument.Third))),
    );
  }
  for (const [selector, which] of [
    ["originalRequest", "original"],
    ["currentRequest", "request"],
  ] as const)
    host.method(CONNECTION_CLASS, false, selector, (self) => connections.request(self, which));
  host.method(CONNECTION_CLASS, false, "start", (self) => connections.start(self));
  host.method(CONNECTION_CLASS, false, "cancel", (self) => connections.cancel(self));
  host.method(CONNECTION_CLASS, false, "scheduleInRunLoop:forMode:", (self, args) =>
    connections.schedule(self, args(0), host.text(args(1))),
  );
  host.method(CONNECTION_CLASS, false, "unscheduleFromRunLoop:forMode:", (self, args) =>
    connections.unschedule(self, args(0), host.text(args(1))),
  );
  host.method(CONNECTION_CLASS, false, "dealloc", (self) => connections.destroy(self));
  return connections;
}
