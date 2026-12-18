import { minimize, Relation, type LpRow, type RelationValue } from "./lp";

const TIER_SLACK = 1e-9;
/** Each free variable is the difference of two non-negative columns. */
const SIGNED = { Columns: 2, Positive: 0, Negative: 1 } as const;
const column = (variable: number, sign: number): number => variable * SIGNED.Columns + sign;

/** `sum(terms) + constant relation 0` over free variables, weighted by an integer priority. */
export interface Equation {
  readonly terms: ReadonlyArray<readonly [variable: number, coefficient: number]>;
  readonly constant: number;
  readonly relation: RelationValue;
  readonly priority: number;
}

interface Soft {
  readonly equation: Equation;
  /** Error columns: shortfall and excess for an equality, one column for an inequality. */
  readonly errors: readonly number[];
}

function lowered(soft: Soft): LpRow {
  const { equation } = soft;
  const terms: Array<readonly [number, number]> = [];
  for (const [variable, coefficient] of equation.terms)
    terms.push(
      [column(variable, SIGNED.Positive), coefficient],
      [column(variable, SIGNED.Negative), -coefficient],
    );
  const [first, second] = soft.errors;
  if (equation.relation === Relation.Equal) {
    if (first !== undefined) terms.push([first, 1]);
    if (second !== undefined) terms.push([second, -1]);
  } else if (first !== undefined)
    terms.push([first, equation.relation === Relation.GreaterOrEqual ? 1 : -1]);
  return { terms, relation: equation.relation, rhs: -equation.constant };
}

/**
 * Solves free variables so that higher-priority equations are satisfied as well as possible
 * before lower ones are considered: each priority is minimized, then bounded for the next.
 */
export function solve(variables: number, equations: readonly Equation[]): number[] {
  const priorities = [...new Set(equations.map((equation) => equation.priority))].toSorted(
    (left, right) => right - left,
  );
  let columns = variables * SIGNED.Columns;
  const softs: Soft[] = equations.map((equation) => {
    const errors = [columns++];
    if (equation.relation === Relation.Equal) errors.push(columns++);
    return { equation, errors };
  });
  const rows = softs.map(lowered);
  const bounds: LpRow[] = [];
  let values: Float64Array = new Float64Array(columns);
  for (const priority of priorities) {
    const objective: Array<readonly [number, number]> = softs
      .filter((soft) => soft.equation.priority === priority)
      .flatMap((soft) => soft.errors.map((column): readonly [number, number] => [column, 1]));
    const result = minimize(columns, [...rows, ...bounds], objective);
    if (!result.feasible) break;
    values = result.values;
    bounds.push({
      terms: objective,
      relation: Relation.LessOrEqual,
      rhs: result.objective + TIER_SLACK,
    });
  }
  return Array.from({ length: variables }, (_, index) => {
    const positive = values[column(index, SIGNED.Positive)] ?? 0,
      negative = values[column(index, SIGNED.Negative)] ?? 0;
    return positive - negative;
  });
}
