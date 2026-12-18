import { expect, test } from "vite-plus/test";
import {
  IDENTITY3,
  IDENTITY4,
  MatrixOrder,
  invert,
  invertAndTranspose,
  multiply,
  rotation,
  translation,
} from "./matrix";
import { MatrixStack } from "./matrix-stack";
import { project, unproject } from "./project";
import { angle, axis, fromMatrix, rotate, slerp } from "./quaternion";

const close = (actual: readonly number[], expected: readonly number[]) =>
  expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value, 5));

test("a translation inverts to the opposite translation", () => {
  const { matrix, invertible } = invert(translation(1, 2, 3), MatrixOrder.Four);
  expect(invertible).toBe(true);
  expect(matrix).toEqual(translation(-1, -2, -3));
});
test("a singular matrix reports itself and returns the identity", () => {
  const singular = IDENTITY4.slice();
  singular[10] = 0;
  const result = invert(singular, MatrixOrder.Four);
  expect(result.invertible).toBe(false);
  expect(result.matrix).toEqual(IDENTITY4);
  expect(invert([0, 0, 0, 0, 0, 0, 0, 0, 0], MatrixOrder.Three).matrix).toEqual(IDENTITY3);
});
test("a matrix times its inverse is the identity", () => {
  const matrix = multiply(rotation(0.7, 1, 2, 3), translation(4, -5, 6), MatrixOrder.Four);
  close(multiply(matrix, invert(matrix, MatrixOrder.Four).matrix, MatrixOrder.Four), IDENTITY4);
});
test("invert and transpose of a 3x3 scale keeps the diagonal reciprocal", () => {
  const { matrix } = invertAndTranspose([2, 0, 0, 0, 4, 0, 0, 0, 8], MatrixOrder.Three);
  expect(matrix).toEqual([0.5, 0, 0, 0, 0.25, 0, 0, 0, 0.125]);
});
test("project maps the center of an orthographic view to the viewport center", () => {
  const [x, y, z] = project([0, 0, 0], IDENTITY4, IDENTITY4, [0, 0, 320, 480]);
  expect([x, y, z]).toEqual([160, 240, 0.5]);
});
test("unproject undoes project", () => {
  const model = translation(0, 0, -5);
  const perspective = [1.5, 0, 0, 0, 0, 2, 0, 0, 0, 0, -1.02, -1, 0, 0, -2.02, 0];
  const viewport = [0, 0, 320, 480] as const;
  const window = project([1, -1, 0.5], model, perspective, viewport);
  const { point, success } = unproject(window, model, perspective, viewport);
  expect(success).toBe(true);
  close(point, [1, -1, 0.5]);
});
test("quaternions from a Z rotation matrix carry its angle and axis", () => {
  const quaternion = fromMatrix(rotation(Math.PI / 2, 0, 0, 1), MatrixOrder.Four);
  expect(angle(quaternion)).toBeCloseTo(Math.PI / 2, 5);
  close(axis(quaternion), [0, 0, 1]);
  close(rotate(quaternion, 1, 0, 0), [0, 1, 0, 0]);
});
test("slerp halfway between identity and a half turn is a quarter turn", () => {
  const half = fromMatrix(
    rotation(Math.PI, 0, 0, 1),
    MatrixOrder.Three === 3 ? MatrixOrder.Four : 0,
  );
  const middle = slerp([0, 0, 0, 1], half, 0.5);
  expect(angle(middle)).toBeCloseTo(Math.PI / 2, 4);
});
test("matrix stacks multiply on the right and keep their base on pop", () => {
  const stack = new MatrixStack();
  stack.translate(1, 2, 3);
  stack.push();
  stack.scale(2, 2, 2);
  expect(stack.size).toBe(2);
  expect(stack.current[0]).toBe(2);
  expect(stack.current[12]).toBe(1);
  stack.pop();
  stack.pop();
  expect(stack.size).toBe(1);
  expect(stack.current).toEqual(translation(1, 2, 3));
});
