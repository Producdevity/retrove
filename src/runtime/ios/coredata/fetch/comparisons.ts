import { AttributeType } from "../constants";
import { isToMany } from "../model/state";
import {
  Option,
  type CompareExpression,
  type Comparison,
  type Expression,
  type Operand,
} from "../../foundation/predicates/nodes";
import type { CdHost } from "../host";
import type { SqlValue } from "../store/database";
import { constant, fragment, negated, some, type Fragment } from "./fragments";
import { translated, type Column, type SqlPaths, type SqlScope } from "./sql";
import type { ColumnValues } from "./values";

/** More values than this in one IN list are looked up in memory. */
const MAX_BOUND = 500;
const COLLECTIONS = ["NSArray", "NSSet", "NSOrderedSet"] as const;
const ASCII = /^[\0-\x7f]*$/u;
const FLIPPED: Partial<Record<Comparison, Comparison>> = {
  ...{ "==": "==", "!=": "!=", "<": ">", "<=": ">=", ">": "<", ">=": "<=" },
};
const isConstant = (operand: Operand) => operand.kind === "literal" || operand.kind === "object";

/** Writes the comparisons of a predicate in SQL, as far as SQL gives the same answers. */
export class SqlComparisons {
  constructor(
    private readonly host: CdHost,
    private readonly paths: SqlPaths,
    private readonly constants: ColumnValues,
  ) {}
  where(node: Expression, scope: SqlScope): Fragment | undefined {
    return translated(node, (comparison) => this.#compare(comparison, scope));
  }
  #compare(node: CompareExpression, scope: SqlScope): Fragment | undefined {
    const { operator, left, right, options } = node;
    if (typeof operator !== "string") return undefined;
    if (node.quantifier) return this.#quantified(node, scope);
    if (operator === "CONTAINS" && isConstant(right)) {
      const member = this.#membership(left, right, scope);
      if (member) return member;
    }
    if (operator === "IN" && isConstant(left)) return this.#membership(right, left, scope);
    if (isConstant(left)) {
      const flipped = FLIPPED[operator],
        column = flipped && this.#column(right, scope);
      return column && this.#against(column, flipped, options, left);
    }
    const column = this.#column(left, scope);
    if (!column) return undefined;
    if (isConstant(right)) return this.#against(column, operator, options, right);
    const other = this.#column(right, scope);
    return other && !options ? this.#columns(column, operator, other) : undefined;
  }
  #column(operand: Operand, scope: SqlScope): Column | undefined {
    if (operand.kind === "path" && operand.target?.kind === "subquery")
      return operand.path === "@count" ? this.#selected(operand.target, scope) : undefined;
    const found = this.paths.origin(operand, scope);
    return found && this.paths.column(found.source, found.path);
  }
  /** SUBQUERY(…).@count */
  #selected(
    { collection, variable, predicate }: Extract<Operand, { kind: "subquery" }>,
    scope: SqlScope,
  ): Column | undefined {
    const members = this.#members(collection, scope);
    if (!members) return undefined;
    const condition = this.where(predicate, {
      self: scope.self,
      variables: new Map(scope.variables).set(variable, members.source),
    });
    if (!condition?.exact) return undefined;
    const { sql, values } = members.select("COUNT(*)", condition);
    return { sql, values, type: AttributeType.Integer64, entity: members.source.entity };
  }
  /** The members of an operand that is a to-many relationship. */
  #members(operand: Operand, scope: SqlScope) {
    const found = this.paths.origin(operand, scope),
      last = found?.path.steps.at(-1);
    if (!found || !last || !isToMany(last) || found.path.attribute || found.path.counted)
      return undefined;
    return this.paths.members(found.source, found.path.steps.slice(0, -1), last);
  }
  /** Whether a relationship has a given member. */
  #membership(collection: Operand, member: Operand, scope: SqlScope): Fragment | undefined {
    const members = this.#members(collection, scope);
    if (!members || member.kind !== "object") return undefined;
    const key = this.constants.key(members.source.entity, member.pointer);
    if (key === undefined || key === null) return undefined;
    const select = members.select("1", fragment(`${members.source.alias}.Z_PK = ${key}`));
    return { ...select, sql: `EXISTS ${select.sql}` };
  }
  /** ANY and ALL over the members of a relationship, or over an attribute of theirs. */
  #quantified(node: CompareExpression, scope: SqlScope): Fragment | undefined {
    const { operator, left, right, options, quantifier } = node;
    if (typeof operator !== "string" || !isConstant(right)) return undefined;
    const found = this.paths.origin(left, scope);
    if (!found || found.path.counted) return undefined;
    const { steps, attribute } = found.path,
      at = steps.findIndex(isToMany),
      relationship = steps[at];
    if (!relationship) return undefined;
    const members = this.paths.members(found.source, steps.slice(0, at), relationship);
    const column =
      members &&
      this.paths.column(members.source, {
        ...{ steps: steps.slice(at + 1), attribute, counted: false },
      });
    const holds = column && this.#against(column, operator, options, right);
    // A member without the attribute has no value to compare, as key-value coding leaves it out.
    const condition = quantifier === "ALL" ? negated(holds) : holds;
    if (!column || !condition?.exact) return undefined;
    const select = members.select("1", {
      ...condition,
      sql: `${column.sql} IS NOT NULL AND ${condition.sql}`,
    });
    return { ...select, sql: `${quantifier === "ALL" ? "NOT " : ""}EXISTS ${select.sql}` };
  }
  #value(column: Column, operand: Operand): SqlValue | undefined {
    const { type, entity } = column;
    if (operand.kind === "literal") {
      if (type !== undefined) return this.constants.literal(type, operand.value);
      return operand.value === null ? null : undefined;
    }
    if (operand.kind !== "object") return undefined;
    return type === undefined
      ? this.constants.key(entity, operand.pointer)
      : this.constants.object(type, operand.pointer);
  }
  #against(
    column: Column,
    operator: Comparison,
    options: number,
    operand: Operand,
  ): Fragment | undefined {
    if (operator === "IN" || operator === "BETWEEN")
      return options ? undefined : this.#listed(column, operator, operand);
    const value = this.#value(column, operand);
    if (value === undefined) return undefined;
    const { sql, type } = column;
    const compared = (text: string, ...more: SqlValue[]) =>
      fragment(text, ...column.values, ...more);
    if (value === null) {
      if (operator === "!=") return compared(`${sql} IS NOT NULL`);
      if (operator === "==" || operator === "<=" || operator === ">=")
        return compared(`${sql} IS NULL`);
      return constant(false);
    }
    if (type === AttributeType.String && typeof value === "string")
      return this.#text(column, operator, options, value);
    switch (operator) {
      case "==":
        return compared(`${sql} = ?`, value);
      case "!=":
        return compared(`${sql} IS NOT ?`, value);
      case "<":
      case "<=":
      case ">":
      case ">=":
        return type === undefined ? undefined : compared(`${sql} ${operator} ?`, value);
      default:
        return undefined;
    }
  }
  #text(
    column: Column,
    operator: Comparison,
    options: number,
    value: string,
  ): Fragment | undefined {
    // SQLite folds the case of ASCII letters only, and knows nothing of diacritics.
    const folds = options === Option.Case;
    if (options && !(folds && ASCII.test(value))) return undefined;
    const sql = folds ? `lower(${column.sql})` : column.sql,
      text = folds ? value.toLowerCase() : value;
    const compared = (condition: string, ...more: SqlValue[]) =>
      fragment(condition, ...column.values, ...more);
    switch (operator) {
      case "==":
        return compared(`${sql} = ?`, text);
      case "!=":
        return compared(`${sql} IS NOT ?`, text);
      case "<":
      case "<=":
      case ">":
      case ">=":
        return compared(`${sql} ${operator} ?`, text);
      case "CONTAINS":
        return text ? compared(`instr(${sql}, ?) > 0`, text) : undefined;
      case "BEGINSWITH":
        return text ? compared(`substr(${sql}, 1, length(?)) = ?`, text, text) : undefined;
      case "ENDSWITH":
        return text ? compared(`substr(${sql}, -length(?)) = ?`, text, text) : undefined;
      default:
        return undefined;
    }
  }
  #listed(column: Column, operator: "IN" | "BETWEEN", operand: Operand): Fragment | undefined {
    const { host } = this;
    if (operand.kind !== "object" || !operand.pointer) return undefined;
    const { pointer } = operand;
    if (!COLLECTIONS.some((name) => host.isKind(pointer, name))) return undefined;
    const values: SqlValue[] = [];
    for (const member of host.items(pointer)) {
      const value = this.#value(column, { kind: "object", pointer: member });
      if (value === undefined || value === null) return undefined;
      values.push(value);
    }
    if (operator === "BETWEEN") {
      const [low, high] = values;
      if (low === undefined || high === undefined) return undefined;
      return fragment(`${column.sql} BETWEEN ? AND ?`, ...column.values, low, high);
    }
    if (!values.length) return constant(false);
    if (values.every((value) => typeof value === "number" && Number.isSafeInteger(value)))
      return fragment(`${column.sql} IN (${values.join(", ")})`, ...column.values);
    if (values.length > MAX_BOUND) return undefined;
    return fragment(
      `${column.sql} IN (${values.map(() => "?").join(", ")})`,
      ...column.values,
      ...values,
    );
  }
  #columns(left: Column, operator: Comparison, right: Column): Fragment | undefined {
    if ((left.type === undefined) !== (right.type === undefined)) return undefined;
    if ((left.type === AttributeType.String) !== (right.type === AttributeType.String))
      return undefined;
    const values = [...left.values, ...right.values];
    if (operator === "==") return fragment(`${left.sql} IS ${right.sql}`, ...values);
    if (operator === "!=") return fragment(`${left.sql} IS NOT ${right.sql}`, ...values);
    if (left.type === undefined) return undefined;
    const ordered = fragment(`${left.sql} ${operator} ${right.sql}`, ...values);
    if (operator === "<" || operator === ">") return ordered;
    if (operator !== "<=" && operator !== ">=") return undefined;
    return some([ordered, fragment(`(${left.sql} IS NULL AND ${right.sql} IS NULL)`, ...values)]);
  }
}
