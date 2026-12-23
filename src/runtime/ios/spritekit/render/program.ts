import { Corner, CORNER_FLOATS, CORNERS } from "./draw-list";

const VERTEX = `#version 300 es
layout(location = 0) in vec3 position;
layout(location = 1) in vec2 coordinate;
layout(location = 2) in vec4 color;
uniform vec2 size;
out vec2 at;
out vec4 tint;
void main() {
  at = coordinate;
  tint = color;
  gl_Position = vec4(
    position.x * 2.0 / size.x - position.z,
    position.z - position.y * 2.0 / size.y,
    0.0,
    position.z);
}`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D image;
uniform sampler2D mask;
uniform vec2 maskScale;
in vec2 at;
in vec4 tint;
out vec4 result;
void main() {
  if (texture(mask, gl_FragCoord.xy * maskScale).a < 0.05) discard;
  result = texture(image, at) * tint;
}`;

export const BATCH_QUADS = 1024;
const INDICES_PER_QUAD = 6;
const { BottomLeft, BottomRight, TopLeft, TopRight } = Corner;
const QUAD_INDICES = [BottomLeft, BottomRight, TopLeft, TopLeft, BottomRight, TopRight] as const;
const VERTEX_WORDS = CORNER_FLOATS + 1;
const Attribute = { Position: 0, Coordinate: 1, Color: 2 } as const;
const POSITION_FLOATS = 3;
const COORDINATE_FLOATS = 2;
const COLOR_BYTES = 4;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("SpriteKit cannot create a shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}
export function link(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vertex));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost())
    throw new Error(`SpriteKit cannot link its shaders: ${gl.getProgramInfoLog(program) ?? ""}`);
  return program;
}

/** The shader program of `Device`, and a buffer that collects rectangles for it. */
export class QuadProgram {
  readonly #floats = new Float32Array(BATCH_QUADS * CORNERS * VERTEX_WORDS);
  readonly #words = new Uint32Array(this.#floats.buffer);
  readonly #size: WebGLUniformLocation | null;
  readonly #maskScale: WebGLUniformLocation | null;
  readonly #program: WebGLProgram;
  #quads = 0;

  constructor(private readonly gl: WebGL2RenderingContext) {
    const program = (this.#program = link(gl, VERTEX, FRAGMENT));
    this.use();
    this.#size = gl.getUniformLocation(program, "size");
    this.#maskScale = gl.getUniformLocation(program, "maskScale");
    gl.uniform1i(gl.getUniformLocation(program, "image"), 0);
    gl.uniform1i(gl.getUniformLocation(program, "mask"), 1);
    this.#createBuffers();
  }
  use(): void {
    this.gl.useProgram(this.#program);
  }
  #createBuffers(): void {
    const { gl } = this;
    gl.bindVertexArray(gl.createVertexArray());
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, this.#floats.byteLength, gl.DYNAMIC_DRAW);
    const word = Float32Array.BYTES_PER_ELEMENT,
      stride = VERTEX_WORDS * word;
    for (const [attribute, count, type, normalized, offset] of [
      [Attribute.Position, POSITION_FLOATS, gl.FLOAT, false, 0],
      [Attribute.Coordinate, COORDINATE_FLOATS, gl.FLOAT, false, POSITION_FLOATS],
      [Attribute.Color, COLOR_BYTES, gl.UNSIGNED_BYTE, true, CORNER_FLOATS],
    ] as const) {
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, count, type, normalized, stride, offset * word);
    }
    const indices = new Uint16Array(BATCH_QUADS * INDICES_PER_QUAD);
    for (let index = 0; index < indices.length; index++)
      indices[index] =
        Math.floor(index / INDICES_PER_QUAD) * CORNERS +
        (QUAD_INDICES[index % INDICES_PER_QUAD] ?? 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  }

  /** The size of the drawing surface in the units of the corners. */
  setSize(width: number, height: number): void {
    this.gl.uniform2f(this.#size, width, height);
  }
  /** The size of the surface in pixels, which the mask covers. */
  setMaskSize(width: number, height: number): void {
    this.gl.uniform2f(this.#maskScale, 1 / width, 1 / height);
  }
  get full(): boolean {
    return this.#quads === BATCH_QUADS;
  }
  push(corners: Float32Array, color: number): void {
    const floats = this.#floats;
    let to = this.#quads * CORNERS * VERTEX_WORDS,
      from = 0;
    for (let corner = 0; corner < CORNERS; corner++) {
      for (let field = 0; field < CORNER_FLOATS; field++) floats[to++] = corners[from++] ?? 0;
      this.#words[to++] = color;
    }
    this.#quads++;
  }
  /** Draws the collected rectangles; returns whether there were any. */
  flush(): boolean {
    const { gl } = this;
    if (!this.#quads) return false;
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.#floats, 0, this.#quads * CORNERS * VERTEX_WORDS);
    gl.drawElements(gl.TRIANGLES, this.#quads * INDICES_PER_QUAD, gl.UNSIGNED_SHORT, 0);
    this.#quads = 0;
    return true;
  }
}
