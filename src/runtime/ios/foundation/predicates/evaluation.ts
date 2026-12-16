import { positionOf } from "../collections/members";
import { comparisonOrder } from "../host/sorting";
import type { FoundationContext } from "../host/types";
import { pointer } from "../operations/host";
import { compileRegex, escapeRegex } from "../text/regular-expression";
import type { Expression, Operand } from "./syntax";

type CompareExpression = Extract<Expression, { kind: "compare" }>;
const MARKS = /\p{M}/gu;

/** A value under comparison: a guest object (0 for nil) or the operands of a "{…}" list. */
type Value = number | readonly number[];

export class PredicateEvaluator {
  constructor(private readonly ctx: FoundationContext) {}

  async matches(expression: Expression, object: number): Promise<boolean> {
    switch (expression.kind) {
      case "constant":
        return expression.value;
      case "not":
        return !(await this.matches(expression.child, object));
      case "and":
        for (const child of expression.children)
          if (!(await this.matches(child, object))) return false;
        return true;
      case "or":
        for (const child of expression.children) if (await this.matches(child, object)) return true;
        return false;
      case "compare":
        return this.quantified(expression, object);
    }
  }
  private async quantified(expression: CompareExpression, object: number): Promise<boolean> {
    const left = await this.value(expression.left, object),
      right = await this.value(expression.right, object);
    if (!expression.quantifier) return this.compare(expression, left, right);
    let matched = 0;
    const members = [...this.members(left)];
    for (const member of members) matched += Number(await this.compare(expression, member, right));
    if (expression.quantifier === "ALL") return matched === members.length;
    return expression.quantifier === "ANY" ? matched > 0 : matched === 0;
  }
  private async value(operand: Operand, object: number): Promise<Value> {
    switch (operand.kind) {
      case "self":
        return object;
      case "object":
        return operand.pointer;
      case "literal":
        if (operand.value === null) return 0;
        return typeof operand.value === "string"
          ? this.ctx.string(operand.value)
          : this.ctx.h.number(operand.value);
      case "path":
        if (!object) return 0;
        return pointer(
          await this.ctx.send(object, "valueForKeyPath:", [this.ctx.string(operand.path)]),
        );
      case "list": {
        const values: number[] = [];
        for (const item of operand.items) {
          const value = await this.value(item, object);
          if (typeof value === "number") values.push(value);
        }
        return values;
      }
    }
  }
  private members(value: Value): readonly number[] {
    if (typeof value !== "number") return value;
    if (!value) return [];
    return this.ctx.isKind(value, "NSDictionary")
      ? this.ctx.h.entries(value).map(([, member]) => member)
      : this.ctx.items(value);
  }
  private async compare(
    expression: CompareExpression,
    left: Value,
    right: Value,
  ): Promise<boolean> {
    const { operator } = expression;
    if (operator === "IN") return this.contains(expression, right, left);
    if (operator === "CONTAINS") return this.contains(expression, left, right);
    if (typeof left !== "number") throw new Error("A predicate list cannot be compared.");
    if (operator === "BETWEEN") {
      const [low = 0, high = 0] = this.members(right);
      if (!left) return false;
      return (await this.order(left, low)) >= 0 && (await this.order(left, high)) <= 0;
    }
    if (typeof right !== "number") throw new Error("A predicate list cannot be compared.");
    if (operator === "==" || operator === "!=") {
      const same = await this.equal(expression, left, right);
      return same === (operator === "==");
    }
    if (!left || !right) return false;
    if (operator === "<" || operator === "<=" || operator === ">" || operator === ">=")
      return ordered(operator, await this.order(left, right));
    return this.matchesText(expression, left, right);
  }
  private async equal(expression: CompareExpression, left: number, right: number) {
    if (left === right) return true;
    if (!left || !right) return false;
    if (this.isText(left) && this.isText(right))
      return this.folded(expression, left) === this.folded(expression, right);
    return Boolean(await this.ctx.send(left, "isEqual:", [right]));
  }
  private async order(left: number, right: number): Promise<number> {
    return comparisonOrder(await this.ctx.send(left, "compare:", [right]));
  }
  private async contains(
    expression: CompareExpression,
    container: Value,
    member: Value,
  ): Promise<boolean> {
    if (typeof member !== "number") throw new Error("A predicate list cannot be a member.");
    if (typeof container === "number" && this.isText(container))
      return this.folded(expression, container).includes(this.folded(expression, member));
    return (await positionOf(this.ctx, this.members(container), member)) >= 0;
  }
  private matchesText(expression: CompareExpression, left: number, right: number): boolean {
    if (!this.isText(left) || !this.isText(right))
      throw new Error(`Can't use ${expression.operator} with an object that is not a string`);
    const value = this.folded(expression, left),
      other = this.folded(expression, right);
    if (expression.operator === "BEGINSWITH") return value.startsWith(other);
    if (expression.operator === "ENDSWITH") return value.endsWith(other);
    const pattern =
      expression.operator === "LIKE"
        ? escapeRegex(other).replaceAll("\\*", "[\\s\\S]*").replaceAll("\\?", "[\\s\\S]")
        : other;
    const regex = compileRegex(`^(?:${pattern})$`, 0);
    if (!regex) throw new Error(`Can't do regex matching, reason: invalid pattern ${other}`);
    return regex.test(value);
  }
  private isText(object: number): boolean {
    return this.ctx.isKind(object, "NSString");
  }
  private folded(expression: CompareExpression, object: number): string {
    let value = object ? this.ctx.text(object) : "";
    if (expression.ignoresDiacritics) value = value.normalize("NFD").replace(MARKS, "");
    return expression.ignoresCase ? value.toLowerCase() : value;
  }
}
function ordered(operator: "<" | "<=" | ">" | ">=", order: number): boolean {
  switch (operator) {
    case "<":
      return order < 0;
    case "<=":
      return order <= 0;
    case ">":
      return order > 0;
    case ">=":
      return order >= 0;
  }
}
