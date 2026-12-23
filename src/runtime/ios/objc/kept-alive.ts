interface Lifetime {
  readonly owned: ReadonlyMap<number, { readonly count: number }>;
  readonly retain: (self: number) => number;
  readonly release: (self: number) => Promise<void>;
}

/** Keeps an object alive while the app's code runs, during which another thread may let go of it. */
export async function keptAlive<T>(
  { owned, retain, release }: Lifetime,
  self: number,
  work: () => Promise<T>,
): Promise<T> {
  // Retained while it deallocates, an object would do so again when released.
  if (!owned.get(self)?.count) return work();
  retain(self);
  try {
    return await work();
  } finally {
    await release(self);
  }
}
