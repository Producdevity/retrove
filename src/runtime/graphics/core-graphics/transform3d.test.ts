import { expect, test } from "vite-plus/test";
import { floatBits } from "../../ios/abi/scalars";
import { IDENTITY3D, transform3DImports, type Transform3D } from "./transform3d";

const setup = () => {
  const stored: number[] = [];
  const imports = transform3DImports((destination, values) => {
    stored.splice(0, stored.length, ...values);
    return destination;
  });
  return (name: string, ...values: number[]): number[] => {
    imports[name]?.((index) => (index ? floatBits(values[index - 1] ?? 0) : 1));
    return stored.map((value) => Math.round(value * 1000) / 1000 + 0);
  };
};
const translated: Transform3D = IDENTITY3D.map((value, index) => [10, 20, 30][index - 12] ?? value);

test("rotations and scales apply before the transform they extend", () => {
  const call = setup();
  expect(call("_CATransform3DRotate", ...translated, Math.PI / 2, 0, 0, 1)).toEqual([
    0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 10, 20, 30, 1,
  ]);
  expect(call("_CATransform3DScale", ...translated, 2, 3, 4)).toEqual([
    2, 0, 0, 0, 0, 3, 0, 0, 0, 0, 4, 0, 10, 20, 30, 1,
  ]);
  expect(call("_CATransform3DMakeTranslation", 10, 20, 30)).toEqual(translated);
});

test("a turn about the vertical axis narrows the front view", () => {
  const call = setup();
  const turned = call("_CATransform3DMakeRotation", Math.PI / 3, 0, 1, 0);
  expect(call("_CATransform3DGetAffineTransform", ...turned)).toEqual([0.5, 0, 0, 1, 0, 0]);
  expect(call("_CATransform3DMakeAffineTransform", 1, 2, 3, 4, 5, 6)).toEqual([
    1, 2, 0, 0, 3, 4, 0, 0, 0, 0, 1, 0, 5, 6, 0, 1,
  ]);
});
