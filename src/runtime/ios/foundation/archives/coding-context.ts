import type { ArchiveFields } from "./graph";

const GENERIC_PREFIX = "$";

/** The dictionary of the object being coded, and the keys NSCoder's unkeyed methods draw from it. */
export class CodingContext {
  private next = 0;
  constructor(readonly fields: ArchiveFields) {}
  /** `$0`, `$1`, ...: unescaped, since keyed names that start with `$` are escaped. */
  nextKey(): string {
    return GENERIC_PREFIX + this.next++;
  }
}
