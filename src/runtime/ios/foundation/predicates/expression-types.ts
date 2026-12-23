import type { Operand } from "./nodes";

/** NSExpressionType. */
export const ExpressionType = {
  Constant: 0,
  EvaluatedObject: 1,
  Variable: 2,
  KeyPath: 3,
  Function: 4,
  UnionSet: 5,
  IntersectSet: 6,
  MinusSet: 7,
  /** Not public: the key path in the arguments of a key path expression. */
  KeyPathSpecifier: 10,
  Subquery: 13,
  Aggregate: 14,
  AnyKey: 15,
  Block: 19,
} as const;
export const SET_TYPES = {
  UNION: ExpressionType.UnionSet,
  INTERSECT: ExpressionType.IntersectSet,
  MINUS: ExpressionType.MinusSet,
} as const;

export function expressionType(node: Operand): number {
  switch (node.kind) {
    case "literal":
    case "object":
    case "element":
      return ExpressionType.Constant;
    case "self":
      return ExpressionType.EvaluatedObject;
    case "variable":
      return ExpressionType.Variable;
    case "path":
      return ExpressionType.KeyPath;
    case "function":
      return ExpressionType.Function;
    case "set":
      return SET_TYPES[node.operation];
    case "subquery":
      return ExpressionType.Subquery;
    case "list":
      return ExpressionType.Aggregate;
    case "anyKey":
      return ExpressionType.AnyKey;
    case "block":
      return ExpressionType.Block;
  }
}
