import type { UIKitHost } from "../host";

/** Retained object properties of one control, released together. */
export class Held {
  private readonly values = new Map<string, number>();
  constructor(private readonly host: UIKitHost) {}
  get(key: string): number {
    return this.values.get(key) ?? 0;
  }
  async set(key: string, pointer: number): Promise<void> {
    const old = this.get(key);
    if (pointer) this.values.set(key, this.host.retain(pointer));
    else this.values.delete(key);
    if (old) await this.host.release(old);
  }
  async clear(): Promise<void> {
    const all = [...this.values.values()];
    this.values.clear();
    for (const pointer of all) await this.host.release(pointer);
  }
}
