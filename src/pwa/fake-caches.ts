const ORIGIN = "https://retrove.test";
type Serve = (path: string) => Promise<Response>;

/** For tests: cache storage in memory, with the calls Retrove makes. */
export class FakeCaches {
  readonly stores = new Map<string, Map<string, Uint8Array<ArrayBuffer>>>();
  constructor(private readonly serve: Serve) {}
  readonly has = async (name: string): Promise<boolean> => this.stores.has(name);
  readonly keys = async (): Promise<string[]> => [...this.stores.keys()];
  readonly delete = async (name: string): Promise<boolean> => this.stores.delete(name);
  readonly open = async (name: string) => {
    const files = this.stores.get(name) ?? new Map<string, Uint8Array<ArrayBuffer>>();
    this.stores.set(name, files);
    const put = async (path: string, response: Response): Promise<void> => {
      files.set(path, new Uint8Array(await response.arrayBuffer()));
    };
    return {
      put,
      addAll: async (paths: readonly string[]): Promise<void> => {
        for (const path of paths) await put(path, await this.serve(path));
      },
      match: async (path: string): Promise<Response | undefined> => {
        const bytes = files.get(path);
        return bytes && new Response(bytes.slice());
      },
      delete: async (path: string): Promise<boolean> => files.delete(path),
      keys: async () => [...files.keys()].map((path) => ({ url: ORIGIN + path })),
    };
  };
  paths(name: string): string[] {
    return [...(this.stores.get(name)?.keys() ?? [])].sort();
  }
  text(name: string, path: string): string {
    return new TextDecoder().decode(this.stores.get(name)?.get(path));
  }
}
