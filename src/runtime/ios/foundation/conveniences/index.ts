import type { FoundationContext } from "../host/types";
import { installComposed } from "./composed";
import { installStreamSerialization } from "./stream-serialization";

/** Methods that only combine what the other Foundation classes already do. */
export function installConveniences(ctx: FoundationContext): void {
  installComposed(ctx);
  installStreamSerialization(ctx);
}
