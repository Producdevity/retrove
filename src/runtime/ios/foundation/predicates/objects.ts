import type { HostMethod, HostResult } from "../../objc/host";
import type { GuestArguments } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import { PredicateEvaluator, unbound } from "./evaluation";
import { PredicateWriter } from "./format-text";
import { settled } from "./guest-calls";
import { pointersOf, withVariables, type Expression, type Operand } from "./nodes";

export const PredicateClass = {
  Base: "NSPredicate",
  Comparison: "NSComparisonPredicate",
  Compound: "NSCompoundPredicate",
  Expression: "NSExpression",
} as const;
export const BOOL_MASK = 0xff;

function predicateClass(node: Expression): string {
  switch (node.kind) {
    case "compare":
      return PredicateClass.Comparison;
    case "and":
    case "or":
    case "not":
      return PredicateClass.Compound;
    default:
      return PredicateClass.Base;
  }
}

/** The guest NSPredicate and NSExpression objects and the nodes they stand for. */
export class PredicateObjects {
  private readonly predicates = new Map<number, Expression>();
  private readonly operands = new Map<number, Operand>();
  readonly evaluator: PredicateEvaluator;
  readonly writer: PredicateWriter;

  constructor(readonly ctx: FoundationContext) {
    this.evaluator = new PredicateEvaluator(ctx, (pointer) => this.operands.get(pointer));
    this.writer = new PredicateWriter(ctx);
  }
  /** Registers a method whose guest calls may raise. */
  method(
    className: string,
    classMethod: boolean,
    selector: string,
    body: (self: number, args: GuestArguments) => HostResult | Promise<HostResult>,
  ): void {
    const method: HostMethod = (self, args) => settled(async () => body(self, args));
    this.ctx.method(className, classMethod, selector, method);
  }
  /** Makes `self` stand for a node and keep its objects alive. */
  setPredicate(self: number, node: Expression): number {
    for (const pointer of pointersOf(node)) this.ctx.retain(pointer);
    this.predicates.set(self, node);
    return self;
  }
  private setOperand(self: number, node: Operand): number {
    for (const pointer of pointersOf(node)) this.ctx.retain(pointer);
    this.operands.set(self, node);
    return self;
  }
  /** An autoreleased predicate for a node, or the object a guest node already names. */
  predicate(node: Expression, cls = this.ctx.h.classPointer(predicateClass(node))): number {
    if (node.kind === "guest") return node.pointer;
    return this.ctx.autorelease(this.setPredicate(this.ctx.alloc(cls), node));
  }
  expression(node: Operand): number {
    const cls = this.ctx.h.classPointer(PredicateClass.Expression);
    return this.ctx.autorelease(this.setOperand(this.ctx.alloc(cls), node));
  }
  expressions(nodes: readonly Operand[]): number {
    return this.ctx.autorelease(this.ctx.array(nodes.map((node) => this.expression(node))));
  }
  nodeOf(predicate: number): Expression | undefined {
    return this.predicates.get(predicate);
  }
  /** The node of an NSExpression; any other object is a constant. */
  operandOf(object: number): Operand {
    return this.operands.get(object) ?? { kind: "object", pointer: object };
  }
  substituted(node: Expression, bindings: ReadonlyMap<string, number>): Expression {
    return withVariables(node, {
      guest: (pointer) => this.predicates.get(pointer),
      variable: (name) => {
        const value = bindings.get(name);
        if (value === undefined) throw unbound(name);
        return this.ctx.isKind(value, "NSNull")
          ? { kind: "literal", value: null }
          : this.operandOf(value);
      },
    });
  }
  async forget(self: number): Promise<void> {
    const nodes = [this.predicates.get(self), this.operands.get(self)];
    this.predicates.delete(self);
    this.operands.delete(self);
    for (const node of nodes)
      if (node) for (const pointer of pointersOf(node)) await this.ctx.release(pointer);
    this.ctx.destroy(self);
  }
}
