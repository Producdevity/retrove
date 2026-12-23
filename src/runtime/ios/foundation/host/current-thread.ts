import { MAIN_THREAD_ID } from "./constants";
import type { FoundationContext } from "./types";

/** The guest thread that runs, for what iOS keeps by thread. */
export const currentThread = ({ threads }: Pick<FoundationContext, "threads">): number =>
  threads?.funcs._pthread_self() ?? MAIN_THREAD_ID;
