import type { LoadResult } from "../host/install-responses";
import type { FoundationContext } from "../host/types";
import { pointer } from "../operations/host";
import { endsLoad, type LoadEvent, type Post, type Transfer } from "./events";

export const PROTOCOL_CLASS = "NSURLProtocol";
const CLIENT_CLASS = "NSURLProtocolDefaultClient";
const BOOL_MASK = 0xff;
type HostLoad = (request: number) => Promise<LoadResult>;
interface ClientCallback {
  readonly selector: string;
  /** The position of the event's objects among the arguments, after the protocol itself. */
  readonly objects: number;
  readonly kind: LoadEvent["kind"];
}
const CALLBACKS: readonly ClientCallback[] = [
  { selector: "URLProtocol:didReceiveResponse:cacheStoragePolicy:", objects: 1, kind: "response" },
  { selector: "URLProtocol:didLoadData:", objects: 1, kind: "data" },
  { selector: "URLProtocolDidFinishLoading:", objects: 0, kind: "finish" },
  { selector: "URLProtocol:didFailWithError:", objects: 1, kind: "error" },
  { selector: "URLProtocol:didReceiveAuthenticationChallenge:", objects: 1, kind: "challenge" },
  {
    selector: "URLProtocol:didCancelAuthenticationChallenge:",
    objects: 1,
    kind: "challengeCancelled",
  },
];
const REDIRECTED = "URLProtocol:wasRedirectedToRequest:redirectResponse:";
const CACHED = "URLProtocol:cachedResponseIsValid:";

/** Loads requests through a registered NSURLProtocol class, or Retrove's own transport. */
export class Transfers {
  /** The classes +registerClass: added, most recent first. */
  private readonly registered: number[] = [];
  private readonly clients = new Map<number, Post>();
  constructor(private readonly ctx: FoundationContext) {
    ctx.hostClass(CLIENT_CLASS, "NSObject");
    for (const { selector, objects, kind } of CALLBACKS)
      this.client(selector, (args) =>
        Promise.resolve([
          { kind, objects: Array.from({ length: objects }, (_, index) => args(index + 1)) },
        ]),
      );
    this.client(REDIRECTED, async (args) => [
      { kind: "redirect", objects: [args(1), args(1 + 1)] },
    ]);
    this.client(CACHED, async (args) => {
      const part = async (selector: string) => pointer(await ctx.send(args(1), selector));
      return [
        { kind: "response", objects: [await part("response")] },
        { kind: "data", objects: [await part("data")] },
        { kind: "finish", objects: [] },
      ];
    });
  }
  private client(
    selector: string,
    read: (args: (index: number) => number) => Promise<readonly LoadEvent[]>,
  ): void {
    this.ctx.method(CLIENT_CLASS, false, selector, async (self, args) => {
      if (!this.clients.has(self)) return;
      for (const event of await read(args)) await this.report(self, event);
    });
  }
  private async report(client: number, { kind, objects }: LoadEvent): Promise<void> {
    if (kind === "data" && !objects[0]) return;
    const owned: number[] = [];
    for (const object of objects)
      if (kind === "data") owned.push(pointer(await this.ctx.send(object, "copy")));
      else owned.push(object && this.ctx.retain(object));
    const post = this.clients.get(client);
    if (endsLoad(kind)) this.clients.delete(client);
    if (post) post({ kind, objects: owned });
    else for (const object of owned) await this.ctx.release(object);
  }
  register(cls: number): void {
    this.unregister(cls);
    this.registered.unshift(cls);
  }
  unregister(cls: number): void {
    const at = this.registered.indexOf(cls);
    if (at >= 0) this.registered.splice(at, 1);
  }
  /** The first protocol class that takes the request, or 0. */
  async handler(request: number, classes: readonly number[] = this.registered): Promise<number> {
    for (const cls of [...classes]) {
      const answer = await this.ctx.send(cls, "canInitWithRequest:", [request]);
      if (Number(answer) & BOOL_MASK) return cls;
    }
    return 0;
  }
  /** Starts loading; every event reaches `post`, possibly before this returns. */
  async open(
    request: number,
    post: Post,
    load: HostLoad,
    classes?: readonly number[],
  ): Promise<Transfer> {
    const cls = await this.handler(request, classes);
    if (cls) return this.start(cls, request, post);
    const { data = 0, response = 0, error = 0 } = await load(request);
    const report = (kind: LoadEvent["kind"], ...objects: number[]) =>
      post({ kind, objects: objects.map(this.ctx.retain) });
    if (error) report("error", error);
    else {
      report("response", response);
      if (data) report("data", data);
      report("finish");
    }
    return { stop: async () => undefined };
  }
  private async start(cls: number, request: number, post: Post): Promise<Transfer> {
    const { ctx } = this;
    const ask = async (self: number, selector: string, args: number[] = []) =>
      pointer(await ctx.send(self, selector, args));
    const canonical = (await ask(cls, "canonicalRequestForRequest:", [request])) || request;
    const client = ctx.alloc(ctx.h.classPointer(CLIENT_CLASS));
    this.clients.set(client, post);
    const protocol = await ask(await ask(cls, "alloc"), "initWithRequest:cachedResponse:client:", [
      canonical,
      0,
      client,
    ]);
    let stopped = false;
    const transfer: Transfer = {
      stop: async () => {
        if (stopped) return;
        stopped = true;
        this.clients.delete(client);
        if (protocol) await ctx.send(protocol, "stopLoading");
        for (const object of [protocol, client]) if (object) ctx.autorelease(object);
      },
    };
    if (protocol) await ctx.send(protocol, "startLoading");
    return transfer;
  }
}
