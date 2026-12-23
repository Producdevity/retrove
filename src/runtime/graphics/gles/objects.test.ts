import { expect, test } from "vite-plus/test";
import { Gles } from "./constants";
import { guestDriver } from "./test-driver";

const TEXTURE = 0x0de1;
const ARRAY = 0x8892;
const FRAMEBUFFER = 0x8d40;

test("binding a name of the guest's own choice creates the object", () => {
  const x = guestDriver();
  x.call("BindTexture", TEXTURE, 2);
  x.call("BindTexture", TEXTURE, 0);
  x.call("BindTexture", TEXTURE, 2);
  expect(x.driver("createTexture")).toHaveLength(1);
  expect(x.integers("GetIntegerv", [0x8069])).toEqual([2]);
  expect([x.generate("Textures"), x.generate("Textures")]).toEqual([1, 3]);
});

test("each kind of object has names of its own", () => {
  const x = guestDriver({ answers: { isTexture: () => true, isBuffer: () => true } });
  x.call("BindTexture", TEXTURE, 7);
  x.call("BindBuffer", ARRAY, 7);
  x.call("BindFramebuffer", FRAMEBUFFER, 7);
  x.call("DeleteBuffers", 1, x.put(Uint32Array.of(7)));
  expect([x.call("IsBuffer", 7), x.call("IsTexture", 7)]).toEqual([0, 1]);
  x.call("BindTexture", TEXTURE, 7);
  expect(x.driver("createTexture")).toHaveLength(1);
});

test("labels follow the kind and name of an object", () => {
  const x = guestDriver(),
    label = x.put(new TextEncoder().encode("floor\0"));
  x.call("BindTexture", TEXTURE, 7);
  x.call("BindBuffer", ARRAY, 7);
  x.call("LabelObjectEXT", 0x1702, 7, 0, label);
  const read = (type: number) => (x.call("GetObjectLabelEXT", type, 7, 32, 0, 64), x.text(64));
  expect([read(0x1702), read(0x9151)]).toEqual(["floor", ""]);
});

test("texture zero takes images again after the bound texture is deleted", () => {
  const x = guestDriver(),
    image = () =>
      x.call("TexImage2D", TEXTURE, 0, Gles.Rgba, 1, 1, 0, Gles.Rgba, Gles.UnsignedByte, 0);
  image();
  const texture = x.generate("Textures");
  x.call("BindTexture", TEXTURE, texture);
  x.call("DeleteTextures", 1, x.put(Uint32Array.of(texture)));
  const bindings = x.driver("bindTexture").length;
  image();
  expect(x.driver("bindTexture").slice(bindings)).toHaveLength(1);
  expect(x.driver("bindTexture").at(-1)?.[1]).not.toBeNull();
});
