import { COMPARISONS, type Comparison, type Expression, type Quantifier } from "./nodes";

/** NSPredicateOperatorType. */
export const OperatorType: Readonly<Record<Comparison, number>> = {
  "<": 0,
  "<=": 1,
  ">": 2,
  ">=": 3,
  "==": 4,
  "!=": 5,
  MATCHES: 6,
  LIKE: 7,
  BEGINSWITH: 8,
  ENDSWITH: 9,
  IN: 10,
  CONTAINS: 99,
  BETWEEN: 100,
};
export const CUSTOM_SELECTOR = 11;
/** NSComparisonPredicateModifier. */
export const Modifier = { Direct: 0, All: 1, Any: 2 } as const;
/** NSCompoundPredicateType. */
export const CompoundType = { Not: 0, And: 1, Or: 2 } as const;

export const comparisonOf = (type: number): Comparison | undefined =>
  COMPARISONS.find((candidate) => OperatorType[candidate] === type);
export const isModifier = (modifier: number): boolean =>
  Object.values(Modifier).some((known) => known === modifier);
export function quantifierOf(modifier: number): Quantifier | undefined {
  if (modifier === Modifier.All) return "ALL";
  return modifier === Modifier.Any ? "ANY" : undefined;
}
export function modifierOf(quantifier: Quantifier | undefined): number {
  if (quantifier === undefined) return Modifier.Direct;
  return quantifier === "ALL" ? Modifier.All : Modifier.Any;
}
/** undefined for an unknown type or a NOT that does not have exactly one child. */
export function compoundOf(type: number, children: readonly Expression[]): Expression | undefined {
  if (type === CompoundType.And) return { kind: "and", children };
  if (type === CompoundType.Or) return { kind: "or", children };
  const [child] = children;
  return type === CompoundType.Not && child && children.length === 1
    ? { kind: "not", child }
    : undefined;
}
