import { positionOf } from "../collections/members";
import { comparisonOrder } from "../host/sorting";
import type { FoundationContext } from "../host/types";
import { compileRegex, escapeRegex } from "../text/regular-expression";
import { ask, invalid } from "./guest-calls";
import { Option, type Comparison, type CompareExpression } from "./nodes";

const MARKS = /\p{M}/gu;
const BOOL_MASK = 0xff;
const COLLECTIONS = ["NSArray", "NSSet", "NSOrderedSet"] as const;

/** Compares the two values of an NSComparisonPredicate. */
export class ValueComparer {
  constructor(private readonly ctx: FoundationContext) {}

  /** The objects of a collection, or the values of a dictionary. */
  members(value: number): readonly number[] {
    const { ctx } = this;
    if (!value) return [];
    if (ctx.isKind(value, "NSDictionary")) return ctx.h.entries(value).map(([, member]) => member);
    if (COLLECTIONS.some((name) => ctx.isKind(value, name))) return ctx.items(value);
    throw invalid("A predicate needs a collection where it found another object");
  }
  async matches(expression: CompareExpression, left: number, right: number): Promise<boolean> {
    const { operator } = expression;
    if (typeof operator === "object") {
      if (!left) return false;
      return (Number(await ask(this.ctx, left, operator.selector, [right])) & BOOL_MASK) !== 0;
    }
    if (operator === "IN") return this.contains(expression, right, left);
    if (operator === "CONTAINS") return this.contains(expression, left, right);
    if (operator === "BETWEEN") {
      const [low = 0, high = 0] = this.members(right);
      if (!left) return false;
      return (
        (await this.order(expression, left, low)) >= 0 &&
        (await this.order(expression, left, high)) <= 0
      );
    }
    if (operator === "==" || operator === "!=") {
      const same = await this.equal(expression, left, right);
      return same === (operator === "==");
    }
    if (!left || !right) return !left && !right && (operator === "<=" || operator === ">=");
    if (operator === "<" || operator === "<=" || operator === ">" || operator === ">=")
      return ordered(operator, await this.order(expression, left, right));
    return this.matchesText(expression, operator, left, right);
  }
  private async equal(expression: CompareExpression, left: number, right: number) {
    if (left === right) return true;
    if (!left || !right) return false;
    if (this.isText(left) && this.isText(right))
      return this.folded(expression, left) === this.folded(expression, right);
    return (Number(await ask(this.ctx, left, "isEqual:", [right])) & BOOL_MASK) !== 0;
  }
  private async order(expression: CompareExpression, left: number, right: number): Promise<number> {
    const { ctx } = this;
    if (!expression.options || !this.isText(left) || !this.isText(right))
      return comparisonOrder(await ask(ctx, left, "compare:", [right]));
    const selector = expression.options & Option.Locale ? "localizedCompare:" : "compare:";
    const folded = (object: number) => ctx.string(this.folded(expression, object));
    return comparisonOrder(await ask(ctx, folded(left), selector, [folded(right)]));
  }
  private async contains(
    expression: CompareExpression,
    container: number,
    member: number,
  ): Promise<boolean> {
    if (container && this.isText(container)) {
      if (!member) return false;
      if (!this.isText(member)) throw invalid("Only a string can be searched for in a string");
      return this.folded(expression, container).includes(this.folded(expression, member));
    }
    const members = this.members(container);
    if (!member || !expression.options || !this.isText(member))
      return (await positionOf(this.ctx, members, member)) >= 0;
    const wanted = this.folded(expression, member);
    return members.some(
      (candidate) => this.isText(candidate) && this.folded(expression, candidate) === wanted,
    );
  }
  private matchesText(
    expression: CompareExpression,
    operator: Comparison,
    left: number,
    right: number,
  ): boolean {
    if (!this.isText(left) || !this.isText(right))
      throw invalid(`Can't use ${operator} with an object that is not a string`);
    const value = this.folded(expression, left),
      other = this.folded(expression, right);
    if (operator === "BEGINSWITH") return value.startsWith(other);
    if (operator === "ENDSWITH") return value.endsWith(other);
    const pattern =
      operator === "LIKE"
        ? escapeRegex(other).replaceAll("\\*", "[\\s\\S]*").replaceAll("\\?", "[\\s\\S]")
        : other;
    const regex = compileRegex(`^(?:${pattern})$`, 0);
    if (!regex) throw invalid(`Can't do regex matching, reason: invalid pattern ${other}`);
    return regex.test(value);
  }
  private isText(object: number): boolean {
    return this.ctx.isKind(object, "NSString");
  }
  private folded(expression: CompareExpression, object: number): string {
    let value = object ? this.ctx.text(object) : "";
    if (expression.options & Option.Diacritic) value = value.normalize("NFD").replace(MARKS, "");
    return expression.options & Option.Case ? value.toLowerCase() : value;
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
