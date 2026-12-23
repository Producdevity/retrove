import { WORD_BYTES } from "../../abi/scalars";
import type { CoreFoundationHost } from "./types";

/**
 * Runs a Foundation method with an NSError output for a CF function: the caller owns the CFError
 * it gets, and its variable stays untouched on success.
 */
export function ownedErrors(
  host: Pick<CoreFoundationHost, "zero" | "heap" | "read" | "write" | "retain">,
): <T>(output: number, run: (error: number) => Promise<T>) => Promise<T> {
  return async (output, run) => {
    if (!output) return run(0);
    const scratch = host.zero(WORD_BYTES);
    try {
      const result = await run(scratch);
      const error = host.read(scratch);
      if (error) host.write(output, host.retain(error));
      return result;
    } finally {
      host.heap.free(scratch);
    }
  };
}
