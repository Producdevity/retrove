import type { FileManagerHost } from "./types";

/** Values set with setTemporaryResourceValue:forKey:, kept per path and retained until replaced. */
export class TemporaryValues {
  private readonly values = new Map<string, Map<string, number>>();
  constructor(private readonly host: Pick<FileManagerHost, "retain" | "release">) {}

  get(path: string, key: string): number | undefined {
    return this.values.get(path)?.get(key);
  }
  async set(path: string, key: string, value: number): Promise<void> {
    const entries = this.values.get(path) ?? new Map<string, number>();
    const previous = entries.get(key);
    if (value) entries.set(key, this.host.retain(value));
    else entries.delete(key);
    this.values.set(path, entries);
    if (previous) await this.host.release(previous);
  }
}
