import type { FoundationContext } from "../host/types";

/** The values +[NSURLProtocol setProperty:forKey:inRequest:] attaches; copies of a request keep them. */
export class RequestProperties {
  private readonly values = new Map<number, Map<string, number>>();
  constructor(private readonly ctx: Pick<FoundationContext, "retain" | "release">) {}

  get(request: number, key: string): number {
    return this.values.get(request)?.get(key) ?? 0;
  }
  async set(request: number, key: string, value: number): Promise<void> {
    const values = this.values.get(request) ?? new Map<string, number>(),
      old = values.get(key);
    this.values.set(request, values);
    if (value) values.set(key, this.ctx.retain(value));
    else values.delete(key);
    if (old) await this.ctx.release(old);
  }
  copy(from: number, to: number): void {
    const values = this.values.get(from);
    if (!values) return;
    for (const value of values.values()) this.ctx.retain(value);
    this.values.set(to, new Map(values));
  }
  async forget(request: number): Promise<void> {
    const values = this.values.get(request);
    this.values.delete(request);
    for (const value of values?.values() ?? []) await this.ctx.release(value);
  }
}
