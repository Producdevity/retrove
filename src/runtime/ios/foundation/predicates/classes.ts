import type { Expression, Operand } from "./nodes";

export const PredicateClass = {
  Base: "NSPredicate",
  Comparison: "NSComparisonPredicate",
  Compound: "NSCompoundPredicate",
  Expression: "NSExpression",
} as const;
const { Base, Expression: EXPRESSION } = PredicateClass;
/** Foundation's private classes, whose names appear in archives. */
export const PrivatePredicate = {
  True: "NSTruePredicate",
  False: "NSFalsePredicate",
  Block: "NSBlockPredicate",
} as const;
export const PrivateExpression = {
  Constant: "NSConstantValueExpression",
  Self: "NSSelfExpression",
  AnyKey: "NSAnyKeyExpression",
  Variable: "NSVariableExpression",
  Function: "NSFunctionExpression",
  KeyPath: "NSKeyPathExpression",
  KeyPathSpecifier: "NSKeyPathSpecifierExpression",
  Aggregate: "NSAggregateExpression",
  Set: "NSSetExpression",
  Subquery: "NSSubqueryExpression",
  Block: "NSBlockExpression",
  /** FIRST, LAST or SIZE between the brackets of `path[…]`. */
  Symbolic: "NSSymbolicExpression",
} as const;
/** The class whose methods are the built-in functions. */
export const UTILITIES = "_NSPredicateUtilities";

/** Every class with its superclass, which comes first. */
export const PREDICATE_CLASSES: readonly (readonly [string, string])[] = [
  [Base, "NSObject"],
  [PredicateClass.Comparison, Base],
  [PredicateClass.Compound, Base],
  ...Object.values(PrivatePredicate).map((name) => [name, Base] as const),
  [EXPRESSION, "NSObject"],
  ...Object.values(PrivateExpression).map(
    (name) =>
      [name, name === PrivateExpression.KeyPath ? PrivateExpression.Function : EXPRESSION] as const,
  ),
  [UTILITIES, "NSObject"],
];

export function predicateClass(node: Expression): string {
  switch (node.kind) {
    case "compare":
      return PredicateClass.Comparison;
    case "and":
    case "or":
    case "not":
      return PredicateClass.Compound;
    case "constant":
      return node.value ? PrivatePredicate.True : PrivatePredicate.False;
    case "test":
      return PrivatePredicate.Block;
    case "guest":
      return Base;
  }
}
export function expressionClass(node: Operand): string {
  switch (node.kind) {
    case "literal":
    case "object":
    case "element":
      return PrivateExpression.Constant;
    case "self":
      return PrivateExpression.Self;
    case "anyKey":
      return PrivateExpression.AnyKey;
    case "variable":
      return PrivateExpression.Variable;
    case "path":
      return PrivateExpression.KeyPath;
    case "function":
      return PrivateExpression.Function;
    case "list":
      return PrivateExpression.Aggregate;
    case "set":
      return PrivateExpression.Set;
    case "subquery":
      return PrivateExpression.Subquery;
    case "block":
      return PrivateExpression.Block;
  }
}
