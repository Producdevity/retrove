import type { GuestHeap } from "./guest-imports";

export type LogMessage = Map<string, string>;
interface LogClient {
  readonly identity: string | undefined;
  filter: number;
}
const HANDLE_BYTES = 4;

/** The asl_open clients and asl_new messages a guest holds, by their opaque pointers. */
export class SystemLogClients {
  readonly #clients = new Map<number, LogClient>();
  readonly #messages = new Map<number, LogMessage>();
  /** Strings asl_get and asl_key returned, which live as long as their message. */
  readonly #strings = new Map<number, Map<string, number>>();
  constructor(private readonly heap: GuestHeap) {}
  open(identity: string | undefined, filter: number): number {
    const handle = this.heap.zero(HANDLE_BYTES);
    if (handle) this.#clients.set(handle, { identity, filter });
    return handle;
  }
  close(handle: number): void {
    if (this.#clients.delete(handle)) this.heap.free(handle);
  }
  client(handle: number): LogClient | undefined {
    return this.#clients.get(handle);
  }
  /** Returns the filter the client had; an unknown client has none to change. */
  setFilter(handle: number, filter: number): number {
    const client = this.#clients.get(handle);
    if (!client) return 0;
    const previous = client.filter;
    client.filter = filter;
    return previous;
  }
  create(): number {
    const handle = this.heap.zero(HANDLE_BYTES);
    if (handle) this.#messages.set(handle, new Map());
    return handle;
  }
  free(handle: number): void {
    if (!this.#messages.delete(handle)) return;
    for (const pointer of this.#strings.get(handle)?.values() ?? []) this.heap.free(pointer);
    this.#strings.delete(handle);
    this.heap.free(handle);
  }
  message(handle: number): LogMessage | undefined {
    return this.#messages.get(handle);
  }
  value(handle: number, key: string | undefined): number {
    const value = key === undefined ? undefined : this.message(handle)?.get(key);
    return value === undefined ? 0 : this.#string(handle, value);
  }
  key(handle: number, index: number): number {
    const key = [...(this.message(handle)?.keys() ?? [])][index];
    return key === undefined ? 0 : this.#string(handle, key);
  }
  #string(handle: number, text: string): number {
    const strings = this.#strings.get(handle) ?? new Map<string, number>();
    this.#strings.set(handle, strings);
    let pointer = strings.get(text);
    if (pointer === undefined) strings.set(text, (pointer = this.heap.string(text)));
    return pointer;
  }
}
