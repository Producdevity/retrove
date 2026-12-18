import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Attribute, Priority, type AttributeValue } from "./attributes";
import type { RelationValue } from "./lp";

/** The "|" of a visual format, replaced by the superview once the constraint is installed. */
export const SUPERVIEW_PLACEHOLDER = -1;

export interface Constraint {
  firstItem: number;
  firstAttribute: AttributeValue;
  relation: RelationValue;
  secondItem: number;
  secondAttribute: AttributeValue;
  multiplier: number;
  constant: number;
  priority: number;
  identifier: number;
  shouldBeArchived: boolean;
  /** The view that holds the constraint, or 0. */
  owner: number;
}

const HORIZONTAL: readonly AttributeValue[] = [
  Attribute.Left,
  Attribute.Right,
  Attribute.Leading,
  Attribute.Trailing,
  Attribute.CenterX,
];
const VERTICAL: readonly AttributeValue[] = [
  Attribute.Top,
  Attribute.Bottom,
  Attribute.CenterY,
  Attribute.Baseline,
];
const SIZES: readonly AttributeValue[] = [Attribute.Width, Attribute.Height];
const ABSOLUTE_SIDES: readonly AttributeValue[] = [Attribute.Left, Attribute.Right];
const RELATIVE_SIDES: readonly AttributeValue[] = [Attribute.Leading, Attribute.Trailing];

const attributeValues = new Set<number>(Object.values(Attribute));
export function isAttribute(value: number): value is AttributeValue {
  return attributeValues.has(value);
}

function invalid(reason: string): never {
  throw new GuestRaise(ExceptionName.InvalidArgument, reason);
}

/** The checks UIKit makes when it creates a constraint. */
export function validate(
  firstItem: number,
  firstAttribute: AttributeValue,
  secondItem: number,
  secondAttribute: AttributeValue,
): void {
  if (!firstItem) invalid("A constraint needs a first item");
  const pairing = "Invalid pairing of layout attributes";
  if (!secondItem) {
    if (secondAttribute !== Attribute.None) invalid(pairing);
    if (!SIZES.includes(firstAttribute))
      invalid("A constraint without a second item must constrain a size attribute");
    return;
  }
  if (secondAttribute === Attribute.None || firstAttribute === Attribute.None) invalid(pairing);
  for (const group of [HORIZONTAL, VERTICAL, SIZES])
    if (group.includes(firstAttribute) !== group.includes(secondAttribute)) invalid(pairing);
  const mixed =
    (ABSOLUTE_SIDES.includes(firstAttribute) && RELATIVE_SIDES.includes(secondAttribute)) ||
    (RELATIVE_SIDES.includes(firstAttribute) && ABSOLUTE_SIDES.includes(secondAttribute));
  if (mixed) invalid(pairing);
}

export function createConstraint(
  firstItem: number,
  firstAttribute: AttributeValue,
  relation: RelationValue,
  secondItem: number,
  secondAttribute: AttributeValue,
  multiplier: number,
  constant: number,
  priority: number = Priority.Required,
): Constraint {
  return {
    firstItem,
    firstAttribute,
    relation,
    secondItem,
    secondAttribute,
    multiplier,
    constant,
    priority,
    identifier: 0,
    shouldBeArchived: false,
    owner: 0,
  };
}

/** The constraints of every NSLayoutConstraint object, and which view holds each. */
export class Constraints {
  readonly #records = new Map<number, Constraint>();
  readonly #held = new Map<number, number[]>();
  add(pointer: number, constraint: Constraint): void {
    this.#records.set(pointer, constraint);
  }
  get(pointer: number): Constraint | undefined {
    return this.#records.get(pointer);
  }
  forget(pointer: number): void {
    this.#records.delete(pointer);
  }
  held(view: number): readonly number[] {
    return this.#held.get(view) ?? [];
  }
  hold(view: number, pointer: number): void {
    const list = this.#held.get(view) ?? [];
    list.push(pointer);
    this.#held.set(view, list);
  }
  release(view: number, pointer: number): boolean {
    const list = this.#held.get(view) ?? [];
    const index = list.indexOf(pointer);
    if (index < 0) return false;
    list.splice(index, 1);
    if (!list.length) this.#held.delete(view);
    return true;
  }
  /** Removes and returns every constraint a view holds. */
  clear(view: number): number[] {
    const list = this.#held.get(view) ?? [];
    this.#held.delete(view);
    return list;
  }
  views(): IterableIterator<number> {
    return this.#held.keys();
  }
}
