import type { HostFunction } from "./host-gates";

/** Lookups that may first download a framework, and that run no guest code and read no register after that. */
const LOADING: ReadonlySet<string> = new Set([
  "_NSClassFromString",
  "_objc_getClass",
  "_objc_getMetaClass",
  "_objc_getRequiredClass",
  "_objc_lookUpClass",
  "_dlsym",
]);

function settled(promise: Promise<unknown>): () => unknown {
  let result = (): unknown => undefined;
  promise.then(
    (value) => (result = () => value ?? 0),
    (error: unknown) => {
      result = () => {
        throw error;
      };
    },
  );
  return () => result();
}

/** Blocks only the calling thread, as a lock does, while such a function downloads something. */
export function waitingForDownload(
  name: string,
  host: HostFunction | undefined,
): HostFunction | undefined {
  if (!host || !LOADING.has(name)) return host;
  return (args) => {
    const value = host(args);
    return value instanceof Promise ? { wait: settled(value) } : value;
  };
}
