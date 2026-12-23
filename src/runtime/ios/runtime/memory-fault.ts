import type { MemoryAccess } from "../../cpu/translation/runner";
import { hex } from "./snapshot";

/** The guest accessed an address nothing is mapped at, and no handler caught it. */
export class GuestMemoryFault extends Error {
  readonly faultAddress: number;
  readonly faultAccess: string;
  constructor(
    readonly pc: number,
    { address, access }: MemoryAccess,
  ) {
    super(`Guest CPU fault at ${hex(pc)}: unmapped ${access} of ${hex(address)}`);
    this.faultAddress = address;
    this.faultAccess = `unmapped ${access}`;
  }
}

/** The access behind an error the CPU threw, or undefined when it is not a memory fault. */
export function faultOf(error: unknown): MemoryAccess | undefined {
  if (!(error instanceof Error)) return undefined;
  const address: unknown = Reflect.get(error, "faultAddress"),
    access: unknown = Reflect.get(error, "faultAccess");
  if (typeof address !== "number" || typeof access !== "string") return undefined;
  const kind = access.includes("fetch") ? "fetch" : access.includes("write") ? "write" : "read";
  return { address, access: kind };
}

const CLASS_LIBRARY = /\/mscorlib\.dll$/i;
/**
 * Whether the bundle's managed code relies on faults: Mono compiles no null checks, and turns the
 * SIGSEGV of a null access into a NullReferenceException. Other apps do without the checks that
 * find such accesses, which cost time in every loop over memory.
 */
export function hasManagedCode(paths: Iterable<string>): boolean {
  for (const path of paths) if (CLASS_LIBRARY.test(path)) return true;
  return false;
}
