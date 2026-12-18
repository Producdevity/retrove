const EPSILON = 1e-9;
const MAX_PIVOTS = 20_000;

export const Relation = { LessOrEqual: -1, Equal: 0, GreaterOrEqual: 1 } as const;
export type RelationValue = (typeof Relation)[keyof typeof Relation];
export type SparseTerms = ReadonlyArray<readonly [column: number, coefficient: number]>;

/** `sum(terms) relation rhs`, over columns that are all non-negative. */
export interface LpRow {
  readonly terms: SparseTerms;
  readonly relation: RelationValue;
  readonly rhs: number;
}
export interface LpResult {
  readonly feasible: boolean;
  readonly objective: number;
  readonly values: Float64Array;
}

class Tableau {
  readonly data: Float64Array;
  readonly basis: number[];
  constructor(
    readonly rows: number,
    readonly columns: number,
  ) {
    this.data = new Float64Array(rows * (columns + 1));
    this.basis = new Array<number>(rows).fill(-1);
  }
  at(row: number, column: number): number {
    return this.data[row * (this.columns + 1) + column] ?? 0;
  }
  put(row: number, column: number, value: number): void {
    this.data[row * (this.columns + 1) + column] = value;
  }
  rhs(row: number): number {
    return this.at(row, this.columns);
  }
  pivot(row: number, column: number): void {
    const width = this.columns + 1,
      scale = this.at(row, column);
    for (let index = 0; index < width; index++) this.put(row, index, this.at(row, index) / scale);
    for (let other = 0; other < this.rows; other++) {
      const factor = this.at(other, column);
      if (other === row || factor === 0) continue;
      for (let index = 0; index < width; index++)
        this.put(other, index, this.at(other, index) - factor * this.at(row, index));
    }
    this.basis[row] = column;
  }
}

function reducedCost(table: Tableau, cost: Float64Array, column: number): number {
  let value = cost[column] ?? 0;
  for (let row = 0; row < table.rows; row++)
    value -= (cost[table.basis[row] ?? 0] ?? 0) * table.at(row, column);
  return value;
}

/** Primal simplex with Bland's rule over the first `allowed` columns. */
function optimize(table: Tableau, cost: Float64Array, allowed: number): void {
  for (let pivots = 0; pivots < MAX_PIVOTS; pivots++) {
    let entering = -1;
    for (let column = 0; column < allowed && entering < 0; column++)
      if (!table.basis.includes(column) && reducedCost(table, cost, column) < -EPSILON)
        entering = column;
    if (entering < 0) return;
    let leaving = -1,
      best = Infinity;
    for (let row = 0; row < table.rows; row++) {
      const entry = table.at(row, entering);
      if (entry <= EPSILON) continue;
      const ratio = table.rhs(row) / entry;
      const tie = Math.abs(ratio - best) <= EPSILON;
      if (
        ratio < best - EPSILON ||
        (tie && (table.basis[row] ?? 0) < (table.basis[leaving] ?? 0))
      ) {
        best = ratio;
        leaving = row;
      }
    }
    if (leaving < 0) return;
    table.pivot(leaving, entering);
  }
}

function objectiveValue(table: Tableau, cost: Float64Array): number {
  let total = 0;
  for (let row = 0; row < table.rows; row++)
    total += (cost[table.basis[row] ?? 0] ?? 0) * table.rhs(row);
  return total;
}

/** Minimizes `objective` over `columns` non-negative variables; two-phase simplex. */
export function minimize(
  columns: number,
  rows: readonly LpRow[],
  objective: SparseTerms,
): LpResult {
  const slackCount = rows.filter((row) => row.relation !== Relation.Equal).length;
  const surplusRows = rows.filter(
    (row) => (row.rhs < 0 ? -row.relation : row.relation) !== Relation.LessOrEqual,
  ).length;
  const artificialStart = columns + slackCount;
  const total = artificialStart + surplusRows;
  const table = new Tableau(rows.length, total);
  let slack = columns,
    artificial = artificialStart;
  rows.forEach((row, index) => {
    const sign = row.rhs < 0 ? -1 : 1,
      relation = row.relation * sign;
    for (const [column, coefficient] of row.terms)
      table.put(index, column, table.at(index, column) + sign * coefficient);
    table.put(index, total, sign * row.rhs);
    if (relation !== Relation.Equal) {
      table.put(index, slack, relation === Relation.LessOrEqual ? 1 : -1);
      if (relation === Relation.LessOrEqual) table.basis[index] = slack;
      slack++;
    }
    if (table.basis[index] === -1) {
      table.put(index, artificial, 1);
      table.basis[index] = artificial++;
    }
  });
  const phaseOne = new Float64Array(total).fill(0, 0, artificialStart).fill(1, artificialStart);
  optimize(table, phaseOne, total);
  if (objectiveValue(table, phaseOne) > Math.sqrt(EPSILON))
    return { feasible: false, objective: Infinity, values: new Float64Array(columns) };
  table.basis.forEach((basic, row) => {
    if (basic < artificialStart) return;
    for (let column = 0; column < artificialStart; column++)
      if (Math.abs(table.at(row, column)) > EPSILON) {
        table.pivot(row, column);
        return;
      }
  });
  const cost = new Float64Array(total);
  for (const [column, coefficient] of objective) cost[column] = (cost[column] ?? 0) + coefficient;
  optimize(table, cost, artificialStart);
  const values = new Float64Array(columns);
  table.basis.forEach((basic, row) => {
    if (basic < columns) values[basic] = table.rhs(row);
  });
  return { feasible: true, objective: objectiveValue(table, cost), values };
}
