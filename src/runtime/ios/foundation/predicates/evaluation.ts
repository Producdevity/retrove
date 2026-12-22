import type { GuestRaise } from "../exceptions";
import { positionOf, invokeBlock } from "../collections/members";
import type { FoundationContext } from "../host/types";
import { ValueComparer } from "./comparison";
import { isFunctionName } from "./function-names";
import { namedElement } from "./function-objects";
import { doubleNumber, FUNCTIONS } from "./functions";
import { ask, askObject, invalid } from "./guest-calls";
import { type CompareExpression, type Expression, type Operand } from "./nodes";

const BOOL_MASK = 0xff;

/** What a predicate is evaluated with. */
export interface Scope {
  readonly object: number;
  /** The bindings of `$name`, by name. */
  readonly variables: ReadonlyMap<string, number>;
  /** The guest dictionary those bindings came from, or 0. */
  readonly dictionary: number;
}
export function scopeFor(ctx: FoundationContext, object: number, dictionary: number): Scope {
  const entries = dictionary ? ctx.h.entries(dictionary) : [];
  const variables = new Map(entries.map(([key, value]) => [ctx.text(key), value]));
  return { object, variables, dictionary };
}
export const unbound = (name: string): GuestRaise =>
  invalid(`Can't get value for '${name}' in the substitution variables`);

export class PredicateEvaluator {
  private readonly comparer: ValueComparer;
  constructor(
    private readonly ctx: FoundationContext,
    private readonly operandOf: (expression: number) => Operand | undefined,
  ) {
    this.comparer = new ValueComparer(ctx);
  }

  async matches(expression: Expression, scope: Scope): Promise<boolean> {
    const { ctx } = this;
    const truth = (value: number | bigint) => (Number(value) & BOOL_MASK) !== 0;
    switch (expression.kind) {
      case "constant":
        return expression.value;
      case "not":
        return !(await this.matches(expression.child, scope));
      case "and":
        for (const child of expression.children)
          if (!(await this.matches(child, scope))) return false;
        return true;
      case "or":
        for (const child of expression.children) if (await this.matches(child, scope)) return true;
        return false;
      case "compare":
        return this.quantified(expression, scope);
      case "test": {
        const result = await invokeBlock(ctx, expression.pointer, [
          scope.object,
          this.dictionary(scope),
        ]);
        return typeof result === "number" && truth(result);
      }
      case "guest": {
        const { pointer } = expression,
          { object } = scope,
          variables = this.dictionary(scope);
        return truth(
          variables
            ? await ask(ctx, pointer, "evaluateWithObject:substitutionVariables:", [
                object,
                variables,
              ])
            : await ask(ctx, pointer, "evaluateWithObject:", [object]),
        );
      }
    }
  }
  private dictionary(scope: Scope): number {
    if (scope.dictionary || !scope.variables.size) return scope.dictionary;
    const { ctx } = this;
    return ctx.h.dictionary(
      ctx.h.classPointer("NSMutableDictionary"),
      [...scope.variables].map(([name, value]) => [ctx.string(name), value] as const),
    );
  }
  private async quantified(expression: CompareExpression, scope: Scope): Promise<boolean> {
    const left = await this.value(expression.left, scope),
      right = await this.value(expression.right, scope);
    if (!expression.quantifier) return this.comparer.matches(expression, left, right);
    const members = [...this.comparer.members(left)],
      any = expression.quantifier === "ANY";
    for (const member of members)
      if ((await this.comparer.matches(expression, member, right)) === any) return any;
    return !any;
  }
  /** The guest object an expression stands for; 0 is nil. */
  async value(operand: Operand, scope: Scope): Promise<number> {
    const { ctx } = this;
    switch (operand.kind) {
      case "self":
        return scope.object;
      case "object":
        return operand.pointer;
      case "literal":
        if (operand.value === null) return 0;
        if (typeof operand.value === "string") return ctx.string(operand.value);
        return operand.real
          ? doubleNumber(ctx, Number(operand.value))
          : ctx.h.number(operand.value);
      case "path": {
        const target = operand.target ? await this.value(operand.target, scope) : scope.object;
        return target ? askObject(ctx, target, "valueForKeyPath:", [ctx.string(operand.path)]) : 0;
      }
      case "variable":
        return this.variable(operand.name, scope);
      case "list":
        return this.array(operand.items, scope);
      case "function":
        return this.call(operand, scope);
      case "set":
        return this.combined(operand, scope);
      case "subquery":
        return this.selected(operand, scope);
      case "block": {
        const items = await this.array(operand.items, scope);
        return Number(
          await invokeBlock(ctx, operand.pointer, [scope.object, items, this.dictionary(scope)]),
        );
      }
      case "anyKey":
      case "element":
        throw invalid(`${operand.kind === "anyKey" ? "ANYKEY" : operand.name} has no value`);
    }
  }
  private async variable(name: string, scope: Scope): Promise<number> {
    const value = scope.variables.get(name);
    if (value === undefined) throw unbound(name);
    if (this.ctx.isKind(value, "NSNull")) return 0;
    const operand = this.operandOf(value);
    return operand ? this.value(operand, scope) : value;
  }
  private async array(items: readonly Operand[], scope: Scope): Promise<number> {
    const { ctx } = this,
      values: number[] = [];
    for (const item of items)
      values.push((await this.value(item, scope)) || ctx.h.singleton("NSNull")());
    return ctx.autorelease(ctx.array(values));
  }
  private async call(
    { name, target, items }: Extract<Operand, { kind: "function" }>,
    scope: Scope,
  ): Promise<number> {
    const { ctx } = this,
      [container, index] = items;
    if (!target && container && index?.kind === "element")
      return namedElement(ctx, await this.value(container, scope), index.name);
    const receiver = target && (await this.value(target, scope)),
      values: number[] = [];
    for (const item of items) values.push(await this.value(item, scope));
    if (receiver !== undefined) return receiver ? askObject(ctx, receiver, name, values) : 0;
    if (!isFunctionName(name)) throw invalid(`Unable to parse function name '${name}'`);
    return FUNCTIONS[name](ctx, values);
  }
  private async combined(
    { operation, left, right }: Extract<Operand, { kind: "set" }>,
    scope: Scope,
  ): Promise<number> {
    const { ctx } = this;
    const first = this.comparer.members(await this.value(left, scope)),
      second = this.comparer.members(await this.value(right, scope));
    const result: number[] = [];
    const add = async (member: number) => {
      if ((await positionOf(ctx, result, member)) < 0) result.push(member);
    };
    for (const member of first)
      if (
        operation === "UNION" ||
        (await positionOf(ctx, second, member)) >= 0 === (operation === "INTERSECT")
      )
        await add(member);
    if (operation === "UNION") for (const member of second) await add(member);
    const set = ctx.autorelease(ctx.alloc(ctx.h.classPointer("NSSet")));
    ctx.items(set).push(...result.map(ctx.retain));
    return set;
  }
  private async selected(
    { collection, variable, predicate }: Extract<Operand, { kind: "subquery" }>,
    scope: Scope,
  ): Promise<number> {
    const { ctx } = this,
      source = await this.value(collection, scope),
      kept: number[] = [];
    if (!source) return 0;
    for (const member of [...this.comparer.members(source)]) {
      const variables = new Map(scope.variables).set(variable, member);
      if (await this.matches(predicate, { object: scope.object, variables, dictionary: 0 }))
        kept.push(member);
    }
    return ctx.autorelease(ctx.array(kept));
  }
}
