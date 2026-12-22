import { HEX_RADIX } from "../host/constants";
import type { FoundationContext } from "../host/types";
import { askObject } from "./guest-calls";
import { Option, type CompareExpression, type Expression, type Operand } from "./nodes";

const RESERVED = new Set(
  (
    "all and any anykey apply beginswith between cast contains endswith false falsepredicate " +
    "first function in intersection last like matches minus nil no none not null or self size " +
    "some subquery tokenmatches true truepredicate union yes"
  ).split(" "),
);
const INFIX = new Map([
  ["add:to:", "+"],
  ["from:subtract:", "-"],
  ["multiply:by:", "*"],
  ["divide:by:", "/"],
  ["raise:toPower:", "**"],
]);
const OPTION_LETTERS = [
  [Option.Case, "c"],
  [Option.Diacritic, "d"],
  [Option.Normalized, "n"],
  [Option.Locale, "l"],
] as const;
const COLLECTIONS = ["NSArray", "NSSet", "NSOrderedSet"] as const;
const quoted = (text: string): string =>
  `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
const address = (pointer: number): string => `0x${pointer.toString(HEX_RADIX)}`;
const isInfix = (operand: Operand): boolean =>
  operand.kind === "set" || (operand.kind === "function" && INFIX.has(operand.name));

/** Writes predicates and expressions back as format strings. */
export class PredicateWriter {
  constructor(private readonly ctx: FoundationContext) {}

  async predicate(node: Expression): Promise<string> {
    switch (node.kind) {
      case "constant":
        return node.value ? "TRUEPREDICATE" : "FALSEPREDICATE";
      case "not":
        return `NOT ${await this.nested(node.child)}`;
      case "and":
      case "or": {
        const [only] = node.children;
        if (!only) return node.kind === "and" ? "TRUEPREDICATE" : "FALSEPREDICATE";
        if (node.children.length === 1) return this.predicate(only);
        const parts: string[] = [];
        for (const child of node.children) parts.push(await this.nested(child));
        return parts.join(node.kind === "and" ? " AND " : " OR ");
      }
      case "compare":
        return this.comparison(node);
      case "test":
        return `BLOCKPREDICATE(${address(node.pointer)})`;
      case "guest":
        return this.ctx.text(await askObject(this.ctx, node.pointer, "predicateFormat"));
    }
  }
  private async nested(node: Expression): Promise<string> {
    const text = await this.predicate(node);
    const compound =
      node.kind === "guest"
        ? this.ctx.isKind(node.pointer, "NSCompoundPredicate")
        : node.kind === "and" || node.kind === "or" || node.kind === "not";
    return compound ? `(${text})` : text;
  }
  private async comparison(node: CompareExpression): Promise<string> {
    const { operator, options, quantifier } = node;
    const letters = OPTION_LETTERS.map(([bit, letter]) => (options & bit ? letter : "")).join("");
    const symbol = typeof operator === "object" ? operator.selector : operator;
    const left = await this.operand(node.left),
      right = await this.operand(node.right);
    return `${quantifier ? `${quantifier} ` : ""}${left} ${symbol}${letters && `[${letters}]`} ${right}`;
  }
  async operand(node: Operand): Promise<string> {
    switch (node.kind) {
      case "literal":
        if (node.value === null) return "nil";
        if (typeof node.value === "boolean") return node.value ? "1" : "0";
        return typeof node.value === "string" ? quoted(node.value) : String(node.value);
      case "object":
        return this.object(node.pointer);
      case "self":
        return "SELF";
      case "anyKey":
        return "ANYKEY";
      case "element":
        return node.name;
      case "path": {
        const path = RESERVED.has(node.path.toLowerCase()) ? `#${node.path}` : node.path;
        return node.target ? `${await this.operand(node.target)}.${path}` : path;
      }
      case "variable":
        return `$${node.name}`;
      case "list":
        return `{${await this.list(node.items)}}`;
      case "function":
        return this.call(node);
      case "set":
        return `${await this.grouped(node.left)} ${node.operation} ${await this.grouped(node.right)}`;
      case "subquery": {
        const { collection, variable, predicate } = node;
        const text = await this.predicate(predicate);
        return `SUBQUERY(${await this.operand(collection)}, $${variable}, ${text})`;
      }
      case "block":
        return `BLOCK(${address(node.pointer)}, {${await this.list(node.items)}})`;
    }
  }
  private async list(items: readonly Operand[]): Promise<string> {
    const parts: string[] = [];
    for (const item of items) parts.push(await this.operand(item));
    return parts.join(", ");
  }
  private async grouped(node: Operand): Promise<string> {
    const text = await this.operand(node);
    return isInfix(node) ? `(${text})` : text;
  }
  private async call(node: Extract<Operand, { kind: "function" }>): Promise<string> {
    const { name, target, items } = node,
      [first, second] = items;
    if (target) {
      const rest = items.length ? `, ${await this.list(items)}` : "";
      return `FUNCTION(${await this.operand(target)}, ${quoted(name)}${rest})`;
    }
    if (first && second) {
      if (name === "objectFrom:withIndex:")
        return `${await this.grouped(first)}[${await this.operand(second)}]`;
      const symbol = INFIX.get(name);
      if (symbol) return `${await this.grouped(first)} ${symbol} ${await this.grouped(second)}`;
    }
    return `${name === "castObject:toType:" ? "CAST" : name}(${await this.list(items)})`;
  }
  private async object(pointer: number): Promise<string> {
    const { ctx } = this;
    if (!pointer) return "nil";
    if (ctx.isKind(pointer, "NSString")) return quoted(ctx.text(pointer));
    const parts: string[] = [];
    if (ctx.isKind(pointer, "NSDictionary"))
      for (const [key, value] of ctx.h.entries(pointer))
        parts.push(`${await this.object(key)}=${await this.object(value)}`);
    else if (COLLECTIONS.some((name) => ctx.isKind(pointer, name)))
      for (const item of ctx.items(pointer)) parts.push(await this.object(item));
    else return ctx.text(await askObject(ctx, pointer, "description"));
    return `{${parts.join(", ")}}`;
  }
}
