import type { Eventually } from "../../ios/libc/files/eventually";

/** Releases guest objects one after another; zero stands for none. */
export function releaseEach(
  pointers: readonly number[],
  release: (pointer: number) => Eventually<void>,
  from = 0,
): Eventually<void> {
  for (let at = from; at < pointers.length; at++) {
    const pointer = pointers[at],
      waits = pointer ? release(pointer) : undefined;
    if (waits) return waits.then(() => releaseEach(pointers, release, at + 1));
  }
}
/** A guest reference several objects keep together, given up with the last of them. */
export class Shared {
  private refs = 1;
  constructor(private readonly dispose: () => Eventually<void>) {}
  retain(): this {
    this.refs++;
    return this;
  }
  release(): Eventually<void> {
    if (--this.refs === 0) return this.dispose();
  }
}
