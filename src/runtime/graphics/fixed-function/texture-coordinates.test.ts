import { expect, test } from "vite-plus/test";
import { floatBits } from "../../ios/abi/scalars";
import { GL } from "./host";
import { fixedFixture } from "./test-fixture";
import { applyTextureCoordinates, INITIAL_TEXTURE_COORDINATES } from "./texture-coordinates";
import { Attribute } from "./shader";

const CURRENT_TEXTURE_COORDS = 0x0b03;
const OUT = 64;

test("glMultiTexCoord4f and 4x set the coordinate of one unit, the latter in 16.16 fixed point", () => {
  const x = fixedFixture();
  x.call("MultiTexCoord4f", GL.Texture0 + 1, ...[0.25, -2, 3, 0.5].map(floatBits));
  x.call("MultiTexCoord4x", GL.Texture0, 65536, -131072, 32768, 65536);
  x.call("ClientActiveTexture", GL.Texture0 + 1);
  x.call("GetFloatv", CURRENT_TEXTURE_COORDS, OUT);
  expect(x.readFloats(OUT, 4)).toEqual([0.25, -2, 3, 0.5]);
  x.call("ClientActiveTexture", GL.Texture0);
  x.call("GetFloatv", CURRENT_TEXTURE_COORDS, OUT);
  expect(x.readFloats(OUT, 4)).toEqual([1, -2, 0.5, 1]);
  expect(x.errors).toEqual([]);
});

test("a unit that does not exist raises GL_INVALID_ENUM and changes nothing", () => {
  const x = fixedFixture();
  x.call("MultiTexCoord4f", GL.Texture0 + 8, ...[1, 1, 1, 1].map(floatBits));
  x.call("MultiTexCoord4x", GL.Texture0 - 1, 0, 0, 0, 0);
  x.call("GetFloatv", CURRENT_TEXTURE_COORDS, OUT);
  expect(x.errors).toEqual([GL.InvalidEnum, GL.InvalidEnum]);
  expect(x.readFloats(OUT, 4)).toEqual([...INITIAL_TEXTURE_COORDINATES]);
});

test("a disabled texcoord array feeds the unit's current coordinate as a constant attribute", () => {
  const calls: number[][] = [];
  const gl = { vertexAttrib4f: (...args: number[]) => calls.push(args) };
  applyTextureCoordinates(
    () => gl,
    [
      [1, 2, 3, 4],
      [5, 6, 7, 8],
    ],
    (attribute) => attribute !== Attribute.TextureStart,
  );
  expect(calls).toEqual([[Attribute.TextureStart + 1, 5, 6, 7, 8]]);
});
