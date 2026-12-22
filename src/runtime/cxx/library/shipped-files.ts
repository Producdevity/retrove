import { readFile } from "node:fs/promises";

const ROOT = new URL("../../../../", import.meta.url);

/** For tests: a fetch that serves the repository's own files, as the development server does. */
export async function fetchShipped(input: RequestInfo | URL): Promise<Response> {
  if (typeof input !== "string") throw new TypeError("Only site paths are served");
  return new Response(new Uint8Array(await readFile(new URL(input.slice(1), ROOT))));
}
