import { Argument } from "../../objc/host";
import { scopeFor } from "./evaluation";
import { arrayArguments, listArguments, parsedFormat, variadicArguments } from "./format-arguments";
import { expressionType } from "./expression-types";
import { isFunctionName } from "./function-names";
import { askObject, invalid } from "./guest-calls";
import type { Operand } from "./nodes";
import { PredicateClass, type PredicateObjects } from "./objects";
import { parseExpression } from "./syntax";
import type { FormatArguments } from "./tokens";

const { Expression: EXPRESSION } = PredicateClass;

export function installExpressions(objects: PredicateObjects): void {
  installConstants(objects);
  installCombinations(objects);
  installAccessors(objects);
}
function installConstants(objects: PredicateObjects): void {
  const { ctx } = objects;
  const factory = (selector: string, node: (args: (index: number) => number) => Operand) =>
    objects.method(EXPRESSION, true, selector, (_cls, args) => objects.expression(node(args)));
  const fromFormat = (format: number, args: FormatArguments) =>
    parsedFormat(ctx, parseExpression, format, args);
  factory("expressionWithFormat:", (args) =>
    fromFormat(args(Argument.First), variadicArguments(ctx, args)),
  );
  factory("expressionWithFormat:arguments:", (args) =>
    fromFormat(args(Argument.First), listArguments(ctx, args(Argument.Second))),
  );
  factory("expressionWithFormat:argumentArray:", (args) =>
    fromFormat(args(Argument.First), arrayArguments(ctx, args(Argument.Second))),
  );
  factory("expressionForConstantValue:", (args) => ({
    kind: "object",
    pointer: args(Argument.First),
  }));
  factory("expressionForEvaluatedObject", () => ({ kind: "self" }));
  factory("expressionForAnyKey", () => ({ kind: "anyKey" }));
  factory("expressionForVariable:", (args) => ({
    kind: "variable",
    name: ctx.text(args(Argument.First)),
  }));
  factory("expressionForKeyPath:", (args) => ({
    kind: "path",
    path: ctx.text(args(Argument.First)),
  }));
}
function installCombinations(objects: PredicateObjects): void {
  const { ctx } = objects;
  const nodes = (array: number) =>
    array ? ctx.items(array).map((item) => objects.operandOf(item)) : [];
  const factory = (selector: string, node: (args: (index: number) => number) => Operand) =>
    objects.method(EXPRESSION, true, selector, (_cls, args) => objects.expression(node(args)));
  factory("expressionForAggregate:", (args) => ({
    kind: "list",
    items: nodes(args(Argument.First)),
  }));
  for (const [name, operation] of [
    ["Union", "UNION"],
    ["Intersect", "INTERSECT"],
    ["Minus", "MINUS"],
  ] as const)
    factory(`expressionFor${name}Set:with:`, (args) => ({
      kind: "set",
      operation,
      left: objects.operandOf(args(Argument.First)),
      right: objects.operandOf(args(Argument.Second)),
    }));
  factory("expressionForSubquery:usingIteratorVariable:predicate:", (args) => ({
    kind: "subquery",
    collection: objects.operandOf(args(Argument.First)),
    variable: ctx.text(args(Argument.Second)),
    predicate: { kind: "guest", pointer: args(Argument.Third) },
  }));
  factory("expressionForFunction:arguments:", (args) => {
    const name = ctx.text(args(Argument.First));
    if (!isFunctionName(name))
      throw invalid(`Unable to parse function name '${name}' into supported selector`);
    return { kind: "function", name, items: nodes(args(Argument.Second)) };
  });
  factory("expressionForFunction:selectorName:arguments:", (args) => ({
    kind: "function",
    target: objects.operandOf(args(Argument.First)),
    name: ctx.text(args(Argument.Second)),
    items: nodes(args(Argument.Third)),
  }));
  objects.method(EXPRESSION, true, "expressionForBlock:arguments:", async (_cls, args) => {
    const items = nodes(args(Argument.Second));
    const pointer = ctx.autorelease(await askObject(ctx, args(Argument.First), "copy"));
    return objects.expression({ kind: "block", pointer, items });
  });
}
function installAccessors(objects: PredicateObjects): void {
  const { ctx } = objects;
  /** Reads a part only some expressions have; asking another expression for it raises. */
  const part = (
    selector: string,
    read: (node: Operand) => number | undefined | Promise<number>,
  ): void =>
    objects.method(EXPRESSION, false, selector, async (self) => {
      const value = await read(objects.operandOf(self));
      if (value === undefined) throw invalid(`-${selector} is not defined for this expression`);
      return value;
    });
  const none = scopeFor(ctx, 0, 0);
  part("expressionType", expressionType);
  part("predicateFormat", async (node) => ctx.string(await objects.writer.operand(node)));
  part("constantValue", (node) => {
    if (node.kind === "list") return objects.expressions(node.items);
    return node.kind === "literal" || node.kind === "object"
      ? objects.evaluator.value(node, none)
      : undefined;
  });
  part("keyPath", (node) => (node.kind === "path" ? ctx.string(node.path) : undefined));
  part("function", (node) => (node.kind === "function" ? ctx.string(node.name) : undefined));
  part("variable", (node) => {
    if (node.kind === "variable") return ctx.string(node.name);
    return node.kind === "subquery" ? ctx.string(node.variable) : undefined;
  });
  part("operand", (node) => {
    if (node.kind === "path") return objects.expression(node.target ?? { kind: "self" });
    return node.kind === "function" && node.target ? objects.expression(node.target) : undefined;
  });
  part("arguments", (node) =>
    node.kind === "function" || node.kind === "block" ? objects.expressions(node.items) : undefined,
  );
  part("collection", (node) => {
    if (node.kind === "list") return objects.expressions(node.items);
    return node.kind === "subquery" ? objects.expression(node.collection) : undefined;
  });
  part("predicate", (node) =>
    node.kind === "subquery" ? objects.predicate(node.predicate) : undefined,
  );
  part("leftExpression", (node) =>
    node.kind === "set" ? objects.expression(node.left) : undefined,
  );
  part("rightExpression", (node) =>
    node.kind === "set" ? objects.expression(node.right) : undefined,
  );
  part("expressionBlock", (node) => (node.kind === "block" ? node.pointer : undefined));
  objects.method(EXPRESSION, false, "expressionValueWithObject:context:", (self, args) =>
    objects.evaluator.value(
      objects.operandOf(self),
      scopeFor(ctx, args(Argument.First), args(Argument.Second)),
    ),
  );
}
