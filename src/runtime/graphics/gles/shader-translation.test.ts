import { expect, test } from "vite-plus/test";
import {
  needsTranslation,
  originalName,
  ShaderStage,
  translatedName,
  translateShader,
} from "./shader-translation";
import { guestDriver } from "./test-driver";

const PLAIN = "void main() { gl_FragColor = vec4(1.0); }";
const DERIVATIVE = `#extension GL_OES_standard_derivatives : enable
precision mediump float;
varying vec2 uv;
uniform sampler2D texture;
void main() { gl_FragColor = texture2D(texture, uv) * fwidth(uv.x); }`;

test("only a shader that names a translated extension needs GLSL ES 3.00", () => {
  expect(needsTranslation(PLAIN)).toBe(false);
  expect(needsTranslation(DERIVATIVE)).toBe(true);
});

test("a fragment shader keeps its lines and renames what GLSL ES 3.00 claims", () => {
  const text = translateShader(ShaderStage.Fragment, DERIVATIVE);
  expect(text.startsWith("#version 300 es\n")).toBe(true);
  expect(text.split("#line 1\n")[1]?.split("\n")).toEqual([
    "",
    "precision mediump float;",
    "in vec2 uv;",
    "uniform sampler2D rv_texture;",
    "void main() { rv_FragColor = texture(rv_texture, uv) * fwidth(uv.x); }",
  ]);
  expect(text).toContain("out mediump vec4 rv_FragColor;");
});

test("a vertex shader's inputs, outputs and instance number are translated", () => {
  const text = translateShader(
    ShaderStage.Vertex,
    "attribute vec4 a; varying vec4 v; void main() { v = a * float(gl_InstanceIDEXT); }",
  );
  expect(text).toContain("in vec4 a; out vec4 v; void main() { v = a * float(gl_InstanceID); }");
});

test("names map to the translation and back, also inside structures", () => {
  expect(translatedName("sample[1].texture")).toBe("rv_sample[1].rv_texture");
  expect(originalName("rv_sample[1].rv_texture")).toBe("sample[1].texture");
  expect(originalName("rv_own")).toBe("rv_own");
  expect(originalName("gl_InstanceID")).toBe("gl_InstanceIDEXT");
});

/** Compiles two shaders, attaches and links them; the guest names of the objects. */
function linked(webgl2: boolean) {
  const x = guestDriver({ webgl2 });
  const text = (value: string) => x.put(new TextEncoder().encode(`${value}\0`));
  const shader = (stage: number, source: string) => {
    const name = Number(x.call("CreateShader", stage));
    x.call("ShaderSource", name, 1, x.put(Uint32Array.of(text(source))), 0);
    x.call("CompileShader", name);
    return name;
  };
  const program = Number(x.call("CreateProgram")),
    vertex = shader(ShaderStage.Vertex, "attribute vec4 patch; void main() {}"),
    fragment = shader(ShaderStage.Fragment, DERIVATIVE);
  for (const name of [vertex, fragment]) x.call("AttachShader", program, name);
  x.call("BindAttribLocation", program, 3, text("patch"));
  x.call("LinkProgram", program);
  x.call("GetUniformLocation", program, text("texture"));
  return { ...x, fragment };
}

test("a program is linked in one language, and its guest sees its own source and names", () => {
  const x = linked(true),
    sources = x.driver("shaderSource").map(([, source]) => String(source));
  expect(sources.map((source) => source.startsWith("#version 300 es"))).toEqual([
    false,
    true,
    true,
  ]);
  expect(x.driver("bindAttribLocation").map((args) => args[2])).toEqual(["patch", "rv_patch"]);
  expect(x.driver("getUniformLocation")[0]?.[1]).toBe("rv_texture");
  x.call("GetShaderSource", x.fragment, 1000, 0, 64);
  expect(x.text(64)).toBe(DERIVATIVE);
  expect(x.integers("GetShaderiv", [x.fragment, 0x8b88])).toEqual([DERIVATIVE.length + 1]);
});

test("WebGL 1 gets the guest's source and its own extension", () => {
  const x = linked(false);
  expect(x.driver("shaderSource").at(-1)?.[1]).toBe(DERIVATIVE);
  expect(x.driver("getExtension")).toContainEqual(["OES_standard_derivatives"]);
  expect(x.driver("getUniformLocation")[0]?.[1]).toBe("texture");
});
