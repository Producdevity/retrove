import { Attribute, Priority, type AttributeValue } from "./attributes";
import { Relation, type RelationValue } from "./lp";
import { solve, type Equation } from "./solver";

/** A view's position in the coordinate space of the view that is being laid out. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}
export interface SystemView {
  readonly id: number;
  /** The superview, which comes earlier in the list; 0 for the root. */
  readonly parent: number;
  /** A view whose frame comes from its autoresizing mask keeps its box. */
  readonly pinned: boolean;
  /** The frame, in the superview's coordinates (the root's box is its own). */
  readonly box: Box;
  /** Negative where the view has no intrinsic size. */
  readonly intrinsic: readonly [width: number, height: number];
  readonly hugging: readonly [horizontal: number, vertical: number];
  readonly compression: readonly [horizontal: number, vertical: number];
}
export interface SystemConstraint {
  readonly first: number;
  readonly firstAttribute: AttributeValue;
  readonly relation: RelationValue;
  /** 0 when the constraint compares with a constant. */
  readonly second: number;
  readonly secondAttribute: AttributeValue;
  readonly multiplier: number;
  readonly constant: number;
  readonly priority: number;
}
type Terms = Map<number, number>;
interface Expression {
  readonly terms: Terms;
  constant: number;
}
interface Edges {
  readonly left: Expression;
  readonly top: Expression;
  readonly width: Expression;
  readonly height: Expression;
}
const HALF = 0.5;
const STAY_PRIORITY = 0;
const PRECISION = 1e6;

function constant(value: number): Expression {
  return { terms: new Map(), constant: value };
}
function variable(index: number): Expression {
  return { terms: new Map([[index, 1]]), constant: 0 };
}
function combine(parts: ReadonlyArray<readonly [Expression, number]>): Expression {
  const result = constant(0);
  for (const [part, scale] of parts) {
    result.constant += part.constant * scale;
    for (const [index, coefficient] of part.terms)
      result.terms.set(index, (result.terms.get(index) ?? 0) + coefficient * scale);
  }
  return result;
}

/** The expression for one layout attribute of a view's four edges. */
export function attributeOf(edges: Edges, attribute: AttributeValue): Expression {
  const { left, top, width, height } = edges;
  switch (attribute) {
    case Attribute.Left:
    case Attribute.Leading:
      return left;
    case Attribute.Right:
    case Attribute.Trailing:
      return combine([
        [left, 1],
        [width, 1],
      ]);
    case Attribute.Top:
      return top;
    case Attribute.Bottom:
    case Attribute.Baseline:
      return combine([
        [top, 1],
        [height, 1],
      ]);
    case Attribute.Width:
      return width;
    case Attribute.Height:
      return height;
    case Attribute.CenterX:
      return combine([
        [left, 1],
        [width, HALF],
      ]);
    case Attribute.CenterY:
      return combine([
        [top, 1],
        [height, HALF],
      ]);
    default:
      return constant(0);
  }
}

function compare(
  left: Expression,
  relation: RelationValue,
  right: Expression,
  priority: number,
): Equation {
  const difference = combine([
    [left, 1],
    [right, -1],
  ]);
  return {
    terms: [...difference.terms].filter(([, coefficient]) => coefficient !== 0),
    constant: difference.constant,
    relation,
    priority,
  };
}

function intrinsicEquations(view: SystemView, edges: Edges): Equation[] {
  const found: Equation[] = [];
  const sides = [
    [edges.width, view.intrinsic[0], 0],
    [edges.height, view.intrinsic[1], 1],
  ] as const;
  for (const [extent, size, axis] of sides) {
    if (size < 0) continue;
    found.push(
      compare(extent, Relation.LessOrEqual, constant(size), view.hugging[axis]),
      compare(extent, Relation.GreaterOrEqual, constant(size), view.compression[axis]),
    );
  }
  return found;
}

export interface FittingSize {
  readonly width: number;
  readonly height: number;
}

class System {
  readonly edges = new Map<number, Edges>();
  readonly #placed = new Map<number, readonly [number, number]>();
  readonly #free: Array<readonly [number, number]> = [];
  readonly equations: Equation[] = [];
  count = 0;
  constructor(
    private readonly root: number,
    private readonly fitting: FittingSize | undefined,
  ) {}
  #slot(initial: number, fixed: boolean): Expression {
    if (fixed) return constant(0);
    this.#free.push([this.count, initial]);
    return variable(this.count++);
  }
  add(view: SystemView): void {
    const { box } = view;
    const outer = this.edges.get(view.parent);
    const [outerLeft = 0, outerTop = 0] = this.#placed.get(view.parent) ?? [];
    const origin = view.id === this.root;
    const at: readonly [number, number] = origin
      ? [0, 0]
      : [outerLeft + box.left, outerTop + box.top];
    this.#placed.set(view.id, at);
    if (view.pinned && !(this.fitting && origin)) {
      const shifted = (own: number, parent?: Expression): Expression =>
        parent
          ? combine([
              [parent, 1],
              [constant(own), 1],
            ])
          : constant(own);
      this.edges.set(view.id, {
        left: shifted(box.left, outer?.left),
        top: shifted(box.top, outer?.top),
        width: constant(box.width),
        height: constant(box.height),
      });
      return;
    }
    const own = {
      left: this.#slot(at[0], origin),
      top: this.#slot(at[1], origin),
      width: this.#slot(box.width, false),
      height: this.#slot(box.height, false),
    };
    this.edges.set(view.id, own);
    for (const extent of [own.width, own.height])
      this.equations.push(compare(extent, Relation.GreaterOrEqual, constant(0), Priority.Required));
    this.equations.push(...intrinsicEquations(view, own));
  }
  fit(): void {
    const rooted = this.edges.get(this.root);
    if (this.fitting && rooted)
      this.equations.push(
        compare(rooted.width, Relation.Equal, constant(this.fitting.width), Priority.Fitting),
        compare(rooted.height, Relation.Equal, constant(this.fitting.height), Priority.Fitting),
      );
  }
  link(item: SystemConstraint): void {
    const first = this.edges.get(item.first),
      second = this.edges.get(item.second);
    if (!first || (item.second && !second)) return;
    const target = second
      ? combine([
          [attributeOf(second, item.secondAttribute), item.multiplier],
          [constant(item.constant), 1],
        ])
      : constant(item.constant);
    this.equations.push(
      compare(attributeOf(first, item.firstAttribute), item.relation, target, item.priority),
    );
  }
  stay(): void {
    for (const [index, initial] of this.#free)
      this.equations.push(
        compare(variable(index), Relation.Equal, constant(initial), STAY_PRIORITY),
      );
  }
}

/**
 * Solves the constraints among `views` inside `root`, whose origin is fixed at zero. A fitting
 * size frees the root's extents and asks for them at the lowest explicit priority.
 */
export function solveSystem(
  root: number,
  views: readonly SystemView[],
  constraints: readonly SystemConstraint[],
  fitting?: FittingSize,
): Map<number, Box> {
  const system = new System(root, fitting);
  for (const view of views) system.add(view);
  system.fit();
  for (const item of constraints) system.link(item);
  system.stay();
  const values = solve(system.count, system.equations);
  const read = (expression: Expression): number => {
    const value = [...expression.terms].reduce(
      (sum, [index, coefficient]) => sum + (values[index] ?? 0) * coefficient,
      expression.constant,
    );
    return Math.round(value * PRECISION) / PRECISION;
  };
  return new Map(
    [...system.edges].map(([id, own]) => [
      id,
      {
        left: read(own.left),
        top: read(own.top),
        width: read(own.width),
        height: read(own.height),
      },
    ]),
  );
}
