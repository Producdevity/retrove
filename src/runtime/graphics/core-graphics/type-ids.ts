import { QUARTZ_TYPES, quartzTypeId } from "../../ios/abi/type-ids";
import type { Imports } from "./context-calls";

export function typeIdImports(): Imports {
  return Object.fromEntries(
    QUARTZ_TYPES.map((name) => [`_${name}GetTypeID`, () => quartzTypeId(name)]),
  );
}
