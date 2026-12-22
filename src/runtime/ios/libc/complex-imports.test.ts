import { expect, test } from "vite-plus/test";
import { doubleFromBits } from "../abi/scalars";
import { GuestWords } from "../objc/host";
import { complexImports } from "./complex-imports";
import { words } from "./posix-fixture";

const imports = complexImports();
function call(name: string, ...parts: number[]): [number, number] {
  const args = parts.flatMap(words);
  const result = imports[`_${name}`]?.((index) => args[index] ?? 0);
  if (!(result instanceof GuestWords)) throw new Error(`${name} did not fill four registers`);
  const [reLow = 0, reHigh = 0, imLow = 0, imHigh = 0] = result.words;
  return [doubleFromBits(reLow, reHigh), doubleFromBits(imLow, imHigh)];
}

/** Function, argument and result; the results are CPython's cmath values. */
const CASES: readonly (readonly [string, number, number, number, number])[] = [
  ["cexp", 0.5, -1.25, 0.5198786860084937, -1.5646111274988195],
  ["cexp", 1e-9, 2e-9, 1.000000001, 2.0000000020000004e-9],
  ["cexp", -3.0, 0.0, 0.049787068367863944, 0.0],
  ["cexp", 2.0, -0.0, 7.38905609893065, -0.0],
  ["clog", 0.5, -1.25, 0.2973535538733464, -1.1902899496825317],
  ["clog", 1e-9, 2e-9, -19.918546880729362, 1.1071487177940904],
  ["clog", -3.0, 0.0, 1.0986122886681098, 3.141592653589793],
  ["clog", 2.0, -0.0, 0.6931471805599453, -0.0],
  ["csqrt", 0.5, -1.25, 0.9608046632337985, -0.6504964265019547],
  ["csqrt", 1e-9, 2e-9, 4.022479320953552e-5, 2.486028939392892e-5],
  ["csqrt", -3.0, 0.0, 0.0, 1.7320508075688772],
  ["csqrt", 2.0, -0.0, 1.4142135623730951, -0.0],
  ["csin", 0.5, -1.25, 0.9053586344209573, -1.4058162504314684],
  ["csin", 1e-9, 2e-9, 1e-9, 2e-9],
  ["csin", -3.0, 0.0, -0.1411200080598672, -0.0],
  ["csin", 2.0, -0.0, 0.9092974268256817, 0.0],
  ["ccos", 0.5, -1.25, 1.6572478640539148, 0.7680009178735728],
  ["ccos", 1e-9, 2e-9, 1.0, -2e-18],
  ["ccos", -3.0, 0.0, -0.9899924966004454, 0.0],
  ["ccos", 2.0, -0.0, -0.4161468365471424, 0.0],
  ["ctan", 0.5, -1.25, 0.1261085664842344, -0.906724804319431],
  ["ctan", 1e-9, 2e-9, 1e-9, 1.9999999999999997e-9],
  ["ctan", -3.0, 0.0, 0.1425465430742778, 0.0],
  ["ctan", 2.0, -0.0, -2.185039863261519, -0.0],
  ["csinh", 0.5, -1.25, 0.16431300276137265, -1.0700996973668526],
  ["csinh", 1e-9, 2e-9, 1e-9, 2e-9],
  ["csinh", -3.0, 0.0, -10.017874927409903, 0.0],
  ["csinh", 2.0, -0.0, 3.626860407847019, -0.0],
  ["ccosh", 0.5, -1.25, 0.355565683247121, -0.49451143013196674],
  ["ccosh", 1e-9, 2e-9, 1.0, 2e-18],
  ["ccosh", -3.0, 0.0, 10.067661995777765, -0.0],
  ["ccosh", 2.0, -0.0, 3.7621956910836314, -0.0],
  ["ctanh", 0.5, -1.25, 1.5839635482844239, -0.8066346988510739],
  ["ctanh", 1e-9, 2e-9, 1e-9, 2e-9],
  ["ctanh", -3.0, 0.0, -0.9950547536867305, 0.0],
  ["ctanh", 2.0, -0.0, 0.9640275800758169, -0.0],
  ["casin", 0.5, -1.25, 0.30798137157211863, -1.0855765577207785],
  ["casin", 1e-9, 2e-9, 1e-9, 2e-9],
  ["casin", -3.0, 0.0, -1.5707963267948966, 1.762747174039086],
  ["casin", 2.0, -0.0, 1.5707963267948966, -1.3169578969248166],
  ["cacos", 0.5, -1.25, 1.262814955222778, 1.0855765577207785],
  ["cacos", 1e-9, 2e-9, 1.5707963257948965, -2e-9],
  ["cacos", -3.0, 0.0, 3.141592653589793, -1.762747174039086],
  ["cacos", 2.0, -0.0, 0.0, 1.3169578969248166],
  ["catan", 0.5, -1.25, 1.1265564408348223, -0.708303336014054],
  ["catan", 1e-9, 2e-9, 1.0000000000000003e-9, 2.0000000000000005e-9],
  ["catan", -3.0, 0.0, -1.2490457723982544, 0.0],
  ["catan", 2.0, -0.0, 1.1071487177940904, -0.0],
  ["casinh", 0.5, -1.25, 0.8988936293694824, -1.0611857724687428],
  ["casinh", 1e-9, 2e-9, 1e-9, 2.0000000000000005e-9],
  ["casinh", -3.0, 0.0, -1.8184464592320668, 0.0],
  ["casinh", 2.0, -0.0, 1.4436354751788103, -0.0],
  ["cacosh", 0.5, -1.25, 1.0855765577207785, -1.262814955222778],
  ["cacosh", 1e-9, 2e-9, 2e-9, 1.5707963257948965],
  ["cacosh", -3.0, 0.0, 1.762747174039086, 3.141592653589793],
  ["cacosh", 2.0, -0.0, 1.3169578969248166, -0.0],
  ["catanh", 0.5, -1.25, 0.1858945085467093, -0.9425141129396175],
  ["catanh", 1e-9, 2e-9, 9.999999999999999e-10, 2e-9],
  ["catanh", -3.0, 0.0, -0.34657359027997264, 1.5707963267948966],
  ["catanh", 2.0, -0.0, 0.5493061443340549, -1.5707963267948966],
];
const RELATIVE_ERROR = 1e-14;
function near(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(RELATIVE_ERROR * Math.abs(expected));
}

test.each(CASES)("%s(%d + %di)", (name, re, im, expectedRe, expectedIm) => {
  for (const variant of [name, `${name}l`]) {
    const [actualRe, actualIm] = call(variant, re, im);
    near(actualRe, expectedRe);
    near(actualIm, expectedIm);
  }
});

test("cpow reads its exponent from the stack, and conj and cproj keep doubles exact", () => {
  const [re, im] = call("cpow", 2, 3, 1.5, -0.5);
  near(re, 7.5281057095957085);
  near(im, 8.280450103554852);
  expect(call("conj", 0.1, -0.2)).toEqual([0.1, 0.2]);
  expect(call("cproj", 1, -Infinity)).toEqual([Infinity, -0]);
});
