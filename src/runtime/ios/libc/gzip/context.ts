import type { GuestMemory } from "../../../memory/guest-memory";
import type { GuestHeap } from "../guest-imports";
import type { Descriptors } from "./descriptors";
import type { GzTable } from "./table";

export interface GzContext {
  readonly cpu: GuestMemory;
  readonly heap: Pick<GuestHeap, "alloc" | "free" | "zero" | "string">;
  readonly table: GzTable;
  readonly descriptors: Descriptors;
}
