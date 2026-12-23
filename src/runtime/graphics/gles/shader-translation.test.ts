import { expect, test } from "vite-plus/test";
import {
  needsTranslation,
  originalName,
  ShaderStage,
  translatedName,
  translateShader,
} from "./shader-translation";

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
    "void main() { rv_FragData[0] = texture(rv_texture, uv) * fwidth(uv.x); }",
  ]);
  expect(text).toContain("out mediump vec4 rv_FragData[1];");
});

test("a vertex shader's inputs, outputs and instance number are translated", () => {
  const text = translateShader(
    ShaderStage.Vertex,
    "attribute vec4 a; varying vec4 v; void main() { v = a * float(gl_InstanceIDEXT); }",
  );
  expect(text).toContain("in vec4 a; out vec4 v; void main() { v = a * float(gl_InstanceID); }");
});

test("a shader may name both of its outputs", () => {
  const text = translateShader(
    ShaderStage.Fragment,
    "#ifdef MRT\ngl_FragData[0] = c;\n#else\ngl_FragColor = c;\n#endif",
  );
  expect(text.match(/^out .*$/gm)).toEqual(["out mediump vec4 rv_FragData[1];"]);
  expect(text.match(/rv_FragData\[0\] = c;/g)).toHaveLength(2);
});

test("names map to the translation and back, also inside structures", () => {
  expect(translatedName("sample[1].texture")).toBe("rv_sample[1].rv_texture");
  expect(originalName("rv_sample[1].rv_texture")).toBe("sample[1].texture");
  expect(originalName("rv_own")).toBe("rv_own");
  expect(originalName("gl_InstanceID")).toBe("gl_InstanceIDEXT");
});
