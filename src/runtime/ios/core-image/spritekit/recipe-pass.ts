import type { Device } from "../../spritekit/render/device";
import { link } from "../../spritekit/render/program";
import type { RenderTarget } from "../../spritekit/render/targets";
import {
  CURVE_PARTS,
  HALF_STEP,
  IDENTITY,
  sampled,
  type Curve,
  type Recipe,
} from "../effects/recipe";
import { CHANNELS } from "../image/raster";

/** One triangle over the whole target. */
const VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0);
}`;
const CORNERS = 3;
/**
 * `adjusted` in effects/recipe.ts for a premultiplied target. Targets have the bottom row
 * first, and what is drawn in place of a node the top one.
 */
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D image;
uniform sampler2D curves;
uniform mat4 weights;
uniform vec4 added;
uniform float power;
uniform float lowest;
uniform float curveParts;
uniform float steps;
uniform float share;
out vec4 result;
vec3 curved(vec3 color) {
  ivec3 part = ivec3(color * curveParts + 0.5);
  return vec3(
    texelFetch(curves, ivec2(part.r, 0), 0).r,
    texelFetch(curves, ivec2(part.g, 0), 0).g,
    texelFetch(curves, ivec2(part.b, 0), 0).b);
}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 source = texelFetch(image, ivec2(at.x, textureSize(image, 0).y - 1 - at.y), 0);
  vec3 color = source.a > 0.0 ? source.rgb / source.a : source.rgb;
  vec3 base = power == 1.0 ? color : pow(clamp(color, 0.0, 1.0), vec3(power));
  vec4 mixed = weights * vec4(base, source.a) + added;
  vec3 changed = mixed.rgb + lowest * min(base.r, min(base.g, base.b));
  if (power != 1.0) changed = pow(max(changed, 0.0), vec3(1.0 / power));
  if (curveParts > 0.0) changed = curved(clamp(changed, 0.0, 1.0));
  if (steps > 0.0) changed = floor(clamp(changed, 0.0, 1.0) * steps + ${HALF_STEP}) / steps;
  float alpha = clamp(mixed.a, 0.0, 1.0);
  result = vec4(clamp(mix(color, changed, share), 0.0, 1.0) * alpha, alpha);
}`;

/** Applies recipes to targets with a shader. */
class RecipePass {
  readonly #gl: WebGL2RenderingContext;
  readonly #program: WebGLProgram;
  readonly #texture: WebGLTexture;
  /** What the texture has samples of. */
  #curves: readonly Curve[] | undefined;

  constructor(gl: WebGL2RenderingContext) {
    this.#gl = gl;
    this.#program = link(gl, VERTEX, FRAGMENT);
    this.#texture = gl.createTexture();
  }
  #place(name: string): WebGLUniformLocation | null {
    return this.#gl.getUniformLocation(this.#program, name);
  }
  /** Without curves the texture only has to be there. */
  #bindCurves(curves = this.#curves ?? []): void {
    const gl = this.#gl;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.#texture);
    if (curves !== this.#curves) {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      const [level, border, height] = [0, 0, 1];
      gl.texImage2D(
        gl.TEXTURE_2D,
        level,
        gl.RGBA32F,
        CURVE_PARTS + 1,
        height,
        border,
        gl.RGBA,
        gl.FLOAT,
        sampled(curves),
      );
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      this.#curves = curves;
    }
    gl.activeTexture(gl.TEXTURE0);
  }
  /** Draws the bound texture changed by the recipe. */
  draw({ power = 1, matrix = IDENTITY, lowest = 0, curves, steps = 0, share = 1 }: Recipe): void {
    const gl = this.#gl,
      columns = CHANNELS + 1,
      isAdded = (_: number, at: number) => at % columns === CHANNELS;
    gl.useProgram(this.#program);
    this.#bindCurves(curves);
    gl.uniform1i(this.#place("image"), 0);
    gl.uniform1i(this.#place("curves"), 1);
    gl.uniformMatrix4fv(
      this.#place("weights"),
      true,
      matrix.filter((value, at) => !isAdded(value, at)),
    );
    gl.uniform4fv(this.#place("added"), matrix.filter(isAdded));
    for (const [name, value] of Object.entries({
      ...{ power, lowest, steps, share },
      curveParts: curves ? CURVE_PARTS : 0,
    }))
      gl.uniform1f(this.#place(name), value);
    gl.drawArrays(gl.TRIANGLES, 0, CORNERS);
  }
}

const passes = new WeakMap<Device, RecipePass>();
/** What the recipe makes of a target, which is given back; its first row is the top one. */
export function develop(device: Device, source: RenderTarget, recipe: Recipe): RenderTarget {
  return device.develop(source, (gl) => {
    let pass = passes.get(device);
    if (!pass) passes.set(device, (pass = new RecipePass(gl)));
    pass.draw(recipe);
  });
}
