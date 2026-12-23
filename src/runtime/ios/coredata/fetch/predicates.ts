import type { CdHost } from "../host";
import type { EntityState } from "../model/state";
import type { Objects } from "../object/objects";
import type { ContextState } from "../object/state";
import { scopeFor } from "../../foundation/predicates/evaluation";
import {
  withVariables,
  type CompareExpression,
  type Expression,
  type Operand,
} from "../../foundation/predicates/nodes";
import { isNumeric, spelledNumber } from "./values";
import { followPath } from "./paths";

const ID_KEY = "objectID";

/** Whether an operand has one value whatever object the predicate meets. */
function isConstant(operand: Operand): boolean {
  switch (operand.kind) {
    case "literal":
    case "object":
      return true;
    case "list":
      return operand.items.every(isConstant);
    case "function":
      return (!operand.target || isConstant(operand.target)) && operand.items.every(isConstant);
    case "path":
      return Boolean(operand.target && isConstant(operand.target));
    default:
      return false;
  }
}
/** Rebuilds a predicate with other operands. */
export async function mapOperands(
  node: Expression,
  change: (operand: Operand, comparison: CompareExpression) => Promise<Operand>,
): Promise<Expression> {
  switch (node.kind) {
    case "not":
      return { kind: "not", child: await mapOperands(node.child, change) };
    case "and":
    case "or": {
      const children: Expression[] = [];
      for (const child of node.children) children.push(await mapOperands(child, change));
      return { kind: node.kind, children };
    }
    case "compare":
      return {
        ...node,
        left: await change(node.left, node),
        right: await change(node.right, node),
      };
    default:
      return node;
  }
}
/** Goes on with the predicates inside SUBQUERY expressions. */
async function mapNested(
  operand: Operand,
  change: (predicate: Expression) => Promise<Expression>,
): Promise<Operand> {
  if (operand.kind === "subquery")
    return {
      ...operand,
      collection: await mapNested(operand.collection, change),
      predicate: await change(operand.predicate),
    };
  if (operand.kind === "path" && operand.target)
    return { ...operand, target: await mapNested(operand.target, change) };
  if (operand.kind === "function") {
    const items: Operand[] = [];
    for (const item of operand.items) items.push(await mapNested(item, change));
    return { ...operand, items };
  }
  return operand;
}

/** Prepares a request's predicate for the store and for objects in memory. */
export class RequestPredicates {
  readonly #host: CdHost;
  constructor(private readonly objects: Objects) {
    this.#host = objects.host;
  }
  /** The parsed predicate with every constant expression worked out. */
  async parsed(predicate: number): Promise<Expression | undefined> {
    if (!predicate) return undefined;
    const { predicates } = this.#host;
    const node = withVariables(
      { kind: "guest", pointer: predicate },
      {
        guest: (pointer) => predicates.nodeOf(pointer),
        variable: (name) => ({ kind: "variable", name }),
      },
    );
    return this.#settled(node);
  }
  #settled(node: Expression): Promise<Expression> {
    const { predicates, ctx } = this.#host;
    return mapOperands(node, async (operand) => {
      if (operand.kind === "literal" || operand.kind === "object") return operand;
      if (isConstant(operand))
        return {
          kind: "object",
          pointer: await predicates.evaluator.value(operand, scopeFor(ctx, 0, 0)),
        };
      return mapNested(operand, (inner) => this.#settled(inner));
    });
  }
  /** The same for objects of a context: ids become objects, and numbers written as text numbers. */
  local(node: Expression, entity: EntityState, context: ContextState): Promise<Expression> {
    return mapOperands(node, async (operand, { left, right }) => {
      const other = operand === left ? right : left;
      if (operand.kind !== "object" && operand.kind !== "literal")
        return mapNested(operand, (inner) => this.local(inner, entity, context));
      const number = this.#spelled(operand, other, entity);
      if (number !== undefined) return { kind: "literal", value: number, real: true };
      if (operand.kind === "literal") return operand;
      const names = other.kind === "path" && other.path.split(".").at(-1) === ID_KEY;
      return names ? operand : this.#object(operand, context);
    });
  }
  /** The number a text constant stands for beside a numeric attribute. */
  #spelled(operand: Operand, other: Operand, entity: EntityState): number | undefined {
    if (other.kind !== "path" || other.target) return undefined;
    const path = followPath(entity, other.path);
    if (!path || "missing" in path || !path.attribute || !isNumeric(path.attribute.type))
      return undefined;
    if (operand.kind === "literal")
      return typeof operand.value === "string" ? spelledNumber(operand.value) : undefined;
    if (operand.kind !== "object" || !this.#host.isKind(operand.pointer, "NSString"))
      return undefined;
    return spelledNumber(this.#host.text(operand.pointer));
  }
  /** Stands the context's own object in for an id or another context's object. */
  #object(operand: Operand & { kind: "object" }, context: ContextState): Operand {
    const { states, stores } = this.objects,
      { pointer } = operand;
    const local = (value: number): number => {
      const id = stores.ids.find(value) ?? states.find(value)?.id;
      if (!id || context.objects.get(id.current.identity)?.pointer === value) return value;
      const top = this.#coordinator(context);
      const known = top && stores.localized(top, id);
      return known ? this.objects.object(context, known).pointer : value;
    };
    const collection = ["NSArray", "NSSet", "NSOrderedSet"].some((name) =>
      pointer ? this.#host.isKind(pointer, name) : false,
    );
    if (!collection) return { kind: "object", pointer: pointer && local(pointer) };
    const members = this.#host.items(pointer),
      changed = members.map(local);
    if (members.every((member, index) => member === changed[index])) return operand;
    return { kind: "object", pointer: this.#host.array(changed) };
  }
  #coordinator(context: ContextState) {
    let top = context;
    while (top.parent) top = top.parent;
    return top.coordinator;
  }
  matches(node: Expression, object: number): Promise<boolean> {
    const { predicates, ctx } = this.#host;
    return predicates.evaluator.matches(node, scopeFor(ctx, object, 0));
  }
}
