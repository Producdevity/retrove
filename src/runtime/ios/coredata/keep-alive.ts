import type { CdHost } from "./host";

/** Holds guest objects while asynchronous work uses them. */
export async function withKeepAlive<Result>(
  host: CdHost,
  objects: readonly number[],
  work: () => Promise<Result>,
): Promise<Result> {
  for (const object of objects) host.retain(object);
  try {
    return await work();
  } finally {
    for (const object of objects) await host.release(object);
  }
}
