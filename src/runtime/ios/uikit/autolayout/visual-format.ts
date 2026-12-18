import {
  Attribute,
  FormatOption,
  Priority,
  STANDARD_SPACING,
  type AttributeValue,
} from "./attributes";
import { Relation, type RelationValue } from "./lp";

/** One side of a constraint made from a format string: a named view or the superview. */
export type Operand = { readonly view: string } | { readonly superview: true };
export interface ConstraintSpec {
  readonly first: Operand;
  readonly firstAttribute: AttributeValue;
  readonly relation: RelationValue;
  readonly second?: Operand;
  readonly secondAttribute: AttributeValue;
  readonly multiplier: number;
  readonly constant: number;
  readonly priority: number;
}
export class FormatError extends Error {}
export interface ParsedFormat {
  readonly constraints: ConstraintSpec[];
  /** Every view the format names, including those that need no constraint. */
  readonly views: string[];
}

interface Predicate {
  readonly relation: RelationValue;
  readonly object: string | number;
  readonly priority: number;
}
interface Item {
  readonly operand: Operand;
  readonly predicates: readonly Predicate[];
}
interface Connection {
  readonly predicates: readonly Predicate[];
}
const SUPERVIEW: Operand = { superview: true };
const NAME = /^[A-Za-z_][A-Za-z0-9_]*/;
const NUMBER = /^\d+(?:\.\d+)?|^\.\d+/;
const RELATIONS = [
  ["==", Relation.Equal],
  ["<=", Relation.LessOrEqual],
  [">=", Relation.GreaterOrEqual],
] as const;
const ALIGNMENT_BITS = [
  Attribute.Left,
  Attribute.Right,
  Attribute.Top,
  Attribute.Bottom,
  Attribute.Leading,
  Attribute.Trailing,
  Attribute.CenterX,
  Attribute.CenterY,
  Attribute.Baseline,
] as const;
const VERTICAL_ALIGNMENTS: readonly AttributeValue[] = [
  Attribute.Top,
  Attribute.Bottom,
  Attribute.CenterY,
  Attribute.Baseline,
];

class Reader {
  position = 0;
  constructor(
    readonly text: string,
    private readonly metrics: ReadonlyMap<string, number>,
  ) {}
  get done(): boolean {
    return this.position >= this.text.length;
  }
  peek(): string {
    return this.text.charAt(this.position);
  }
  take(token: string): boolean {
    if (!this.text.startsWith(token, this.position)) return false;
    this.position += token.length;
    return true;
  }
  expect(token: string): void {
    if (!this.take(token)) this.fail(`expected '${token}'`);
  }
  fail(message: string): never {
    throw new FormatError(`${message} at character ${this.position}`);
  }
  match(pattern: RegExp): string | undefined {
    const found = pattern.exec(this.text.slice(this.position))?.[0];
    if (found) this.position += found.length;
    return found;
  }
  /** A number, or the value of a metric. */
  quantity(): number {
    const number = this.match(NUMBER);
    if (number) return Number(number);
    const name = this.match(NAME);
    const value = name === undefined ? undefined : this.metrics.get(name);
    if (value === undefined) return this.fail(`unknown metric '${name ?? this.peek()}'`);
    return value;
  }
  predicate(): Predicate {
    const relation = RELATIONS.find(([token]) => this.take(token))?.[1] ?? Relation.Equal;
    const number = this.match(NUMBER);
    let object: string | number;
    if (number) object = Number(number);
    else {
      const name = this.match(NAME);
      if (name === undefined) return this.fail("expected a predicate");
      object = this.metrics.get(name) ?? name;
    }
    return { relation, object, priority: this.take("@") ? this.quantity() : Priority.Required };
  }
  predicates(): Predicate[] {
    if (!this.take("(")) return [this.predicate()];
    const list = [this.predicate()];
    while (this.take(",")) list.push(this.predicate());
    this.expect(")");
    return list;
  }
  item(): Item {
    if (this.take("|")) return { operand: SUPERVIEW, predicates: [] };
    this.expect("[");
    const name = this.match(NAME);
    if (name === undefined) return this.fail("expected a view name");
    const predicates = this.peek() === "(" ? this.predicates() : [];
    this.expect("]");
    return { operand: { view: name }, predicates };
  }
  connection(): Connection {
    if (!this.take("-")) return { predicates: [spacing(0)] };
    if (this.peek() === "[" || this.peek() === "|")
      return { predicates: [spacing(STANDARD_SPACING)] };
    const predicates = this.predicates();
    this.expect("-");
    return { predicates };
  }
}
function spacing(value: number): Predicate {
  return { relation: Relation.Equal, object: value, priority: Priority.Required };
}

function spec(
  first: Operand,
  firstAttribute: AttributeValue,
  relation: RelationValue,
  second: Operand | undefined,
  secondAttribute: AttributeValue,
  constant: number,
  priority: number,
): ConstraintSpec {
  return {
    first,
    firstAttribute,
    relation,
    ...(second ? { second } : {}),
    secondAttribute,
    multiplier: 1,
    constant,
    priority,
  };
}

function sizes(item: Item, size: AttributeValue): ConstraintSpec[] {
  return item.predicates.map((predicate) =>
    typeof predicate.object === "number"
      ? spec(
          item.operand,
          size,
          predicate.relation,
          undefined,
          Attribute.None,
          predicate.object,
          predicate.priority,
        )
      : spec(
          item.operand,
          size,
          predicate.relation,
          { view: predicate.object },
          size,
          0,
          predicate.priority,
        ),
  );
}

function connections(
  previous: Item,
  connection: Connection,
  next: Item,
  [start, end]: readonly [AttributeValue, AttributeValue],
): ConstraintSpec[] {
  return connection.predicates.map((predicate) => {
    const distance = typeof predicate.object === "number" ? predicate.object : STANDARD_SPACING;
    const [first, firstAttribute, second, secondAttribute] =
      "superview" in previous.operand
        ? [next.operand, start, previous.operand, start]
        : "superview" in next.operand
          ? [next.operand, end, previous.operand, end]
          : [next.operand, start, previous.operand, end];
    return spec(
      first,
      firstAttribute,
      predicate.relation,
      second,
      secondAttribute,
      distance,
      predicate.priority,
    );
  });
}

function alignments(items: readonly Item[], options: number, vertical: boolean): ConstraintSpec[] {
  const found: ConstraintSpec[] = [];
  for (const attribute of ALIGNMENT_BITS) {
    if (!(options & (1 << attribute))) continue;
    if (VERTICAL_ALIGNMENTS.includes(attribute) === vertical)
      throw new FormatError("alignment options must be perpendicular to the layout direction");
    const views = items.filter((item) => "view" in item.operand);
    views.forEach((item, index) => {
      const previous = views[index - 1];
      if (previous)
        found.push(
          spec(
            item.operand,
            attribute,
            Relation.Equal,
            previous.operand,
            attribute,
            0,
            Priority.Required,
          ),
        );
    });
  }
  return found;
}

/** Parses a visual format string into constraints between named views and the superview. */
export function parseVisualFormat(
  format: string,
  options: number,
  metrics: ReadonlyMap<string, number>,
): ParsedFormat {
  const reader = new Reader(format.replaceAll(/\s+/g, ""), metrics);
  const vertical = reader.take("V:");
  if (!vertical) reader.take("H:");
  const direction = options & FormatOption.DirectionMask;
  const explicit = direction === FormatOption.LeftToRight || direction === FormatOption.RightToLeft;
  const edges: readonly [AttributeValue, AttributeValue] = vertical
    ? [Attribute.Top, Attribute.Bottom]
    : explicit
      ? [Attribute.Left, Attribute.Right]
      : [Attribute.Leading, Attribute.Trailing];
  const size = vertical ? Attribute.Height : Attribute.Width;
  let previous = reader.item();
  const items: Item[] = [previous];
  const found: ConstraintSpec[] = sizes(previous, size);
  while (!reader.done) {
    const connection = reader.connection(),
      next = reader.item();
    if ("superview" in previous.operand && "superview" in next.operand)
      reader.fail("the superview cannot be connected to itself");
    found.push(...connections(previous, connection, next, edges), ...sizes(next, size));
    items.push(next);
    previous = next;
  }
  if (items.every((item) => "superview" in item.operand))
    reader.fail("a format needs at least one view");
  return {
    constraints: [...found, ...alignments(items, options, Boolean(vertical))],
    views: items.flatMap((item) => ("view" in item.operand ? [item.operand.view] : [])),
  };
}
