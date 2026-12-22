/** The parsed form behind NSPredicate and NSExpression objects. */
export type Literal = string | number | bigint | boolean | null;
export type SetOperation = "UNION" | "INTERSECT" | "MINUS";
export type Element = "FIRST" | "LAST" | "SIZE";
export type Operand =
  /** `real` marks a number written as a double, which decides integer or real arithmetic. */
  | { readonly kind: "literal"; readonly value: Literal; readonly real?: boolean }
  | { readonly kind: "object"; readonly pointer: number }
  | { readonly kind: "self" }
  | { readonly kind: "anyKey" }
  | { readonly kind: "path"; readonly path: string; readonly target?: Operand }
  | { readonly kind: "variable"; readonly name: string }
  | { readonly kind: "list"; readonly items: readonly Operand[] }
  | { readonly kind: "element"; readonly name: Element }
  /** A built-in function, or a message when there is a target. */
  | {
      readonly kind: "function";
      readonly name: string;
      readonly target?: Operand;
      readonly items: readonly Operand[];
    }
  | {
      readonly kind: "set";
      readonly operation: SetOperation;
      readonly left: Operand;
      readonly right: Operand;
    }
  | {
      readonly kind: "subquery";
      readonly collection: Operand;
      readonly variable: string;
      readonly predicate: Expression;
    }
  | { readonly kind: "block"; readonly pointer: number; readonly items: readonly Operand[] };

export const COMPARISONS = [
  "==",
  "!=",
  "<",
  "<=",
  ">",
  ">=",
  "BEGINSWITH",
  "ENDSWITH",
  "CONTAINS",
  "LIKE",
  "MATCHES",
  "IN",
  "BETWEEN",
] as const;
export type Comparison = (typeof COMPARISONS)[number];
export type Quantifier = "ANY" | "ALL";
/** NSComparisonPredicateOptions. */
export const Option = { Case: 1, Diacritic: 2, Normalized: 4, Locale: 8 } as const;
export interface CompareExpression {
  readonly kind: "compare";
  /** A comparison, or the selector to send to the left value. */
  readonly operator: Comparison | { readonly selector: string };
  readonly left: Operand;
  readonly right: Operand;
  readonly quantifier?: Quantifier | undefined;
  readonly options: number;
}
export type Expression =
  | { readonly kind: "constant"; readonly value: boolean }
  | { readonly kind: "not"; readonly child: Expression }
  | { readonly kind: "and" | "or"; readonly children: readonly Expression[] }
  | CompareExpression
  /** Any NSPredicate object, which may be of an app's own subclass. */
  | { readonly kind: "guest"; readonly pointer: number }
  | { readonly kind: "test"; readonly pointer: number };

/** Every guest object a node keeps alive. */
export function* pointersOf(node: Expression | Operand): Generator<number> {
  switch (node.kind) {
    case "object":
    case "guest":
    case "test":
    case "block":
      if (node.pointer) yield node.pointer;
      break;
    case "not":
      yield* pointersOf(node.child);
      break;
    case "and":
    case "or":
      for (const child of node.children) yield* pointersOf(child);
      break;
    case "compare":
    case "set":
      yield* pointersOf(node.left);
      yield* pointersOf(node.right);
      break;
    case "subquery":
      yield* pointersOf(node.collection);
      yield* pointersOf(node.predicate);
      break;
  }
  if ("target" in node && node.target) yield* pointersOf(node.target);
  if ("items" in node) for (const item of node.items) yield* pointersOf(item);
}

export interface Substitution {
  readonly variable: (name: string) => Operand;
  /** The parsed form of a nested predicate object, unless an app class implements it. */
  readonly guest: (pointer: number) => Expression | undefined;
}
function boundOperand(node: Operand, by: Substitution): Operand {
  const each = (items: readonly Operand[]) => items.map((item) => boundOperand(item, by));
  switch (node.kind) {
    case "variable":
      return by.variable(node.name);
    case "path":
      return node.target ? { ...node, target: boundOperand(node.target, by) } : node;
    case "list":
    case "block":
      return { ...node, items: each(node.items) };
    case "function":
      return {
        ...node,
        items: each(node.items),
        ...(node.target && { target: boundOperand(node.target, by) }),
      };
    case "set":
      return {
        ...node,
        left: boundOperand(node.left, by),
        right: boundOperand(node.right, by),
      };
    case "subquery": {
      const { variable } = node;
      return {
        ...node,
        collection: boundOperand(node.collection, by),
        predicate: withVariables(node.predicate, {
          guest: by.guest,
          variable: (name) => (name === variable ? { kind: "variable", name } : by.variable(name)),
        }),
      };
    }
    default:
      return node;
  }
}
/** The predicate with every `$variable` replaced. */
export function withVariables(node: Expression, by: Substitution): Expression {
  switch (node.kind) {
    case "not":
      return { kind: "not", child: withVariables(node.child, by) };
    case "and":
    case "or":
      return { ...node, children: node.children.map((child) => withVariables(child, by)) };
    case "compare":
      return {
        ...node,
        left: boundOperand(node.left, by),
        right: boundOperand(node.right, by),
      };
    case "guest": {
      const parsed = by.guest(node.pointer);
      return parsed ? withVariables(parsed, by) : node;
    }
    default:
      return node;
  }
}
