import type { SqlValue } from "../store/database";

/** A condition in SQL. One that is not exact lets through records the predicate may refuse. */
export interface Fragment {
  readonly sql: string;
  readonly values: readonly SqlValue[];
  readonly exact: boolean;
}
export const fragment = (sql: string, ...values: SqlValue[]): Fragment => ({
  sql,
  values,
  exact: true,
});
export const constant = (holds: boolean): Fragment => fragment(holds ? "1" : "0");

/** What is known of a conjunction when some parts have no SQL. */
export function every(parts: readonly (Fragment | undefined)[]): Fragment | undefined {
  const known = parts.filter((part) => part !== undefined);
  if (!known.length) return parts.length ? undefined : constant(true);
  return {
    sql: `(${known.map((part) => part.sql).join(" AND ")})`,
    values: known.flatMap((part) => part.values),
    exact: known.length === parts.length && known.every((part) => part.exact),
  };
}
export function some(parts: readonly (Fragment | undefined)[]): Fragment | undefined {
  const known = parts.filter((part) => part !== undefined);
  if (known.length < parts.length) return undefined;
  if (!known.length) return constant(false);
  return {
    sql: `(${known.map((part) => part.sql).join(" OR ")})`,
    values: known.flatMap((part) => part.values),
    exact: known.every((part) => part.exact),
  };
}
/** The opposite, true where a comparison with a missing value says neither. */
export const negated = (part: Fragment | undefined): Fragment | undefined =>
  part?.exact ? { ...part, sql: `(${part.sql} IS NOT 1)` } : undefined;
