import { expect, test } from "vite-plus/test";
import { Relation } from "./lp";
import { solve, type Equation } from "./solver";

const REQUIRED = 1000;
const equation = (
  terms: Equation["terms"],
  constant: number,
  relation: Equation["relation"],
  priority = REQUIRED,
): Equation => ({ terms, constant, relation, priority });

test("required equalities fix free variables, including negative ones", () => {
  const [x = NaN, y = NaN] = solve(2, [
    equation([[0, 1]], 7, Relation.Equal),
    equation(
      [
        [0, 1],
        [1, 1],
      ],
      4,
      Relation.Equal,
    ),
  ]);
  expect(x).toBeCloseTo(-7);
  expect(y).toBeCloseTo(3);
});

test("a higher priority wins over a lower one however far apart the values are", () => {
  const [x = NaN] = solve(1, [
    equation([[0, 1]], -10, Relation.Equal, 750),
    equation([[0, 1]], -1000, Relation.Equal, 250),
  ]);
  expect(x).toBeCloseTo(10);
});

test("inequalities bound lower priorities and the lowest tier decides what is left", () => {
  const [x = NaN] = solve(1, [
    equation([[0, 1]], -10, Relation.GreaterOrEqual),
    equation([[0, 1]], -20, Relation.LessOrEqual, 250),
    equation([[0, 1]], -30, Relation.Equal, 100),
  ]);
  expect(x).toBeCloseTo(20);
});

test("conflicting required equations are minimally violated instead of failing", () => {
  const [x = NaN] = solve(1, [
    equation([[0, 1]], -10, Relation.Equal),
    equation([[0, 1]], -12, Relation.Equal),
    equation([[0, 1]], -10, Relation.Equal),
  ]);
  expect(x).toBeCloseTo(10);
});

test("unconstrained variables keep the value of a weak equation", () => {
  const [x = NaN, y = NaN] = solve(2, [
    equation([[0, 1]], -5, Relation.Equal, 0),
    equation([[1, 1]], -9, Relation.Equal),
  ]);
  expect([x, y].map(Math.round)).toEqual([5, 9]);
});
