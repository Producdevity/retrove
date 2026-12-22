import type { LoadResult } from "../host/install-responses";
import type { FoundationContext } from "../host/types";
import type { LoadEvent, Transfer } from "./events";
import type { Transfers } from "./transfers";

export interface CollectionHooks {
  /** Takes the outcome at once; its objects are released when the caller's pool drains. */
  finished(result: LoadResult): void;
  /** Answers with the request to follow, or 0 to end with the redirect response. */
  redirect?(request: number, response: number, proceed: (request: number) => void): Promise<void>;
  challenge?(challenge: number, cancelled: boolean): Promise<void>;
}
const isBytes = (value: unknown): value is Uint8Array => value instanceof Uint8Array;
type HostLoad = (request: number) => Promise<LoadResult>;

/** Gathers a whole load for the callers that receive it in one piece. */
export class Collection {
  private readonly events: LoadEvent[] = [];
  private readonly chunks: number[] = [];
  /** Every event object, owned until the load is over. */
  private readonly held: number[] = [];
  private response = 0;
  private transfer: Transfer | undefined;
  private waking = false;
  private done = false;
  constructor(
    private readonly ctx: FoundationContext,
    private readonly transfers: Transfers,
    private readonly hooks: CollectionHooks,
    private readonly load: HostLoad,
    private readonly classes?: readonly number[],
  ) {}

  async start(request: number): Promise<void> {
    this.transfer = undefined;
    const transfer = await this.transfers.open(
      request,
      (event) => {
        this.events.push(event);
        this.advance();
      },
      this.load,
      this.classes,
    );
    if (this.done) await transfer.stop();
    else this.transfer = transfer;
  }
  async stop(): Promise<void> {
    this.done = true;
    await this.transfer?.stop();
    this.letGo();
  }
  /** Takes the events that need no guest call; the others wait for the next `drain`. */
  private advance(): void {
    while (!this.done && !this.waking) {
      const event = this.events[0];
      if (!event) return;
      const [object = 0] = event.objects;
      switch (event.kind) {
        case "response":
          this.keep(object);
          this.response = object;
          break;
        case "data":
          this.chunks.push(this.keep(object));
          break;
        case "finish":
          this.finish({ response: this.response, data: this.data() });
          return;
        case "error":
          this.finish({ response: this.response, data: this.data(), error: this.keep(object) });
          return;
        default:
          this.waking = true;
          this.ctx.state.mainRequests.push(() => this.drain());
          return;
      }
      this.events.shift();
    }
  }
  private keep(object: number): number {
    if (object) this.held.push(object);
    return object;
  }
  private letGo(): void {
    const { events, held, ctx } = this;
    const waiting = events.splice(0).flatMap((event) => event.objects);
    for (const object of [...held.splice(0), ...waiting]) if (object) ctx.autorelease(object);
  }
  private data(): number {
    const { ctx, chunks } = this,
      [only = 0] = chunks;
    if (chunks.length === 1) return only;
    const parts = chunks.map((chunk) => ctx.h.plist(chunk)).filter(isBytes);
    const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
    let at = 0;
    for (const part of parts) {
      bytes.set(part, at);
      at += part.length;
    }
    return ctx.h.property(bytes);
  }
  private finish(result: LoadResult): void {
    this.done = true;
    this.events.shift();
    this.hooks.finished(result);
    this.letGo();
    this.ctx.state.mainRequests.push(async () => this.transfer?.stop());
  }
  /** Handles a redirect or a challenge, which ask guest code. */
  async drain(): Promise<void> {
    if (!this.waking) return;
    this.waking = false;
    const event = this.events.shift();
    if (!event || this.done) return;
    const [first = 0, second = 0] = event.objects.map((object) => this.keep(object));
    if (event.kind === "redirect") await this.redirect(first, second);
    else await this.hooks.challenge?.(first, event.kind === "challengeCancelled");
    this.advance();
  }
  private async redirect(request: number, response: number): Promise<void> {
    await this.transfer?.stop();
    // A protocol often fails its own load once it has reported a redirect.
    for (const event of this.events.splice(0))
      for (const object of event.objects) this.keep(object);
    const proceed = (next: number): void => {
      if (this.done) return;
      if (next) {
        this.ctx.retain(next);
        this.ctx.state.mainRequests.push(async () => {
          if (!this.done) await this.start(next);
          await this.ctx.release(next);
        });
      } else this.finish({ response, data: this.data() });
    };
    if (this.hooks.redirect) await this.hooks.redirect(request, response, proceed);
    else proceed(request);
  }
}
