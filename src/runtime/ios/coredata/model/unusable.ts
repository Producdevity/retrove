import type { CdHost } from "../host";
import type { Operand } from "../../foundation/predicates/nodes";

const UNUSABLE_CLASS = "RetroveUnusableExpression";
const VALUE = "value";

/** Reasons, by the object whose value nobody can work out. */
const hosts = new WeakMap<CdHost, Map<number, string>>();

function reasonsOf(host: CdHost): Map<number, string> {
  const known = hosts.get(host);
  if (known) return known;
  const reasons = new Map<number, string>();
  hosts.set(host, reasons);
  host.core.registry.hostClass(UNUSABLE_CLASS, "NSObject");
  host.method(UNUSABLE_CLASS, false, VALUE, (self) => {
    throw new Error(reasons.get(self));
  });
  return reasons;
}
/** Stands for an archived expression this runtime cannot evaluate, and fails once it is used. */
export function unusable(host: CdHost, reason: string): Operand {
  const reasons = reasonsOf(host),
    pointer = host.make(UNUSABLE_CLASS);
  reasons.set(pointer, reason);
  return { kind: "function", name: VALUE, target: { kind: "object", pointer }, items: [] };
}
