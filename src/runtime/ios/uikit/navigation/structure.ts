import { floatBits, floatFromBits, WORD_BYTES } from "../../abi/scalars";
import { structureMethod } from "../host";
import type { NavigationHost } from "./host";

/** A property made of CGFloats, such as CGAffineTransform or UIEdgeInsets, kept per instance. */
export function installStructure(
  host: Pick<NavigationHost, "method" | "structure" | "write">,
  className: string,
  name: string,
  fallback: readonly number[],
): (self: number) => readonly number[] {
  const values = new Map<number, readonly number[]>();
  host.structure(
    className,
    false,
    name,
    structureMethod((self, _args, destination) => {
      (values.get(self) ?? fallback).forEach((value, index) =>
        host.write(destination + index * WORD_BYTES, floatBits(value)),
      );
    }),
  );
  host.method(
    className,
    false,
    `set${name.slice(0, 1).toUpperCase()}${name.slice(1)}:`,
    (self, args) => {
      values.set(
        self,
        fallback.map((_, index) => floatFromBits(args(index))),
      );
    },
  );
  return (self) => values.get(self) ?? fallback;
}
