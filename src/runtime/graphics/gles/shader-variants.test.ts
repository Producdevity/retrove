import { expect, test } from "vite-plus/test";
import { ShaderStage } from "./shader-translation";
import { guestDriver } from "./test-driver";

const VERTEX = "attribute vec4 patch; void main() {}";
const DERIVATIVE = `#extension GL_OES_standard_derivatives : enable
uniform sampler2D texture;
void main() { gl_FragColor = texture2D(texture, vec2(0.0)) * fwidth(gl_FragCoord.x); }`;
const Status = { Delete: 0x8b80, Compile: 0x8b81 } as const;
const isTranslated = (source: unknown) => String(source).startsWith("#version 300 es");

/** A program of two shaders whose driver compiles the sources that `accepts` takes. */
function mixed({
  webgl2 = true,
  accepts = () => true,
}: { webgl2?: boolean; accepts?: (source: string) => boolean } = {}) {
  const sources = new Map<unknown, string>();
  const x = guestDriver({
    webgl2,
    answers: {
      shaderSource: (shader, source) => void sources.set(shader, String(source)),
      getShaderParameter: (shader) => accepts(sources.get(shader) ?? ""),
      isShader: () => true,
    },
  });
  const chars = (value: string) => x.put(new TextEncoder().encode(`${value}\0`));
  const shader = (stage: number, source: string) => {
    const name = Number(x.call("CreateShader", stage));
    x.call("ShaderSource", name, 1, x.put(Uint32Array.of(chars(source))), 0);
    x.call("CompileShader", name);
    return name;
  };
  const program = Number(x.call("CreateProgram")),
    vertex = shader(ShaderStage.Vertex, VERTEX),
    fragment = shader(ShaderStage.Fragment, DERIVATIVE);
  for (const name of [vertex, fragment]) x.call("AttachShader", program, name);
  /** The languages of the shaders that the driver links. */
  const link = () => {
    const start = x.calls.length,
      attached = new Set(x.driver("attachShader").map((args) => args[1]));
    x.call("LinkProgram", program);
    for (const { name, args } of x.calls.slice(start)) {
      if (name === "attachShader") attached.add(args[1]);
      if (name === "detachShader") attached.delete(args[1]);
      if (name === "linkProgram") break;
    }
    return Array.from(attached, (object) => isTranslated(sources.get(object)));
  };
  return { ...x, chars, program, vertex, fragment, link };
}

test("a program is linked in one language, and its guest sees its own source and names", () => {
  const x = mixed();
  x.call("BindAttribLocation", x.program, 3, x.chars("patch"));
  expect(x.link()).toEqual([true, true]);
  x.call("GetUniformLocation", x.program, x.chars("texture"));
  expect(x.driver("bindAttribLocation").map((args) => args[2])).toEqual(["patch", "rv_patch"]);
  expect(x.driver("getUniformLocation")[0]?.[1]).toBe("rv_texture");
  x.call("GetShaderSource", x.fragment, 1000, 0, 64);
  expect(x.text(64)).toBe(DERIVATIVE);
  expect(x.integers("GetShaderiv", [x.fragment, 0x8b88])).toEqual([DERIVATIVE.length + 1]);
});

test("WebGL 1 gets the guest's source and its own extension", () => {
  const x = mixed({ webgl2: false });
  expect(x.link()).toEqual([false, false]);
  expect(x.driver("getExtension")).toContainEqual(["OES_standard_derivatives"]);
  x.call("GetUniformLocation", x.program, x.chars("texture"));
  expect(x.driver("getUniformLocation")[0]?.[1]).toBe("texture");
});

test("deleted shaders live until their program lets them go", () => {
  const x = mixed();
  for (const name of [x.vertex, x.fragment]) x.call("DeleteShader", name);
  expect(x.driver("deleteShader")).toEqual([]);
  expect(x.integers("GetShaderiv", [x.vertex, Status.Delete])).toEqual([1]);
  expect(x.call("IsShader", x.vertex)).toBe(1);
  x.link();
  x.link();
  // The vertex shader's translation is made once and goes with it.
  expect(x.driver("createShader")).toHaveLength(3);
  x.call("DetachShader", x.program, x.vertex);
  expect(x.driver("deleteShader")).toHaveLength(2);
  x.call("DeleteProgram", x.program);
  expect(x.driver("deleteShader")).toHaveLength(3);
});

test("a shader that compiles only untranslated is linked that way", () => {
  const x = mixed({ accepts: (source) => !isTranslated(source) });
  expect(x.integers("GetShaderiv", [x.fragment, Status.Compile])).toEqual([1]);
  expect(x.link()).toEqual([false, false]);
  x.call("GetUniformLocation", x.program, x.chars("texture"));
  expect(x.driver("getUniformLocation")[0]?.[1]).toBe("texture");
});

test("a shader that compiles in neither language reports the translation's failure", () => {
  const x = mixed({ accepts: (source) => source === VERTEX });
  expect(x.integers("GetShaderiv", [x.fragment, Status.Compile])).toEqual([0]);
  expect(isTranslated(x.driver("shaderSource").at(-1)?.[1])).toBe(true);
});
