import { GL, type GraphicsBridge } from "./host";
import { normalMatrix } from "./matrix";
import { PALETTE_MATRICES } from "./matrix-stack";
import type { FixedState } from "./state";

/** GL_MAX_VERTEX_UNITS_OES of a PowerVR SGX: matrices that may move one vertex. */
export const VERTEX_UNITS = 4;
const COMPONENTS = "xyzw";

/** The palette a draw blends its vertices with. */
export interface PaletteDraw {
  /** Matrices per vertex. */
  readonly units: number;
  readonly matrices: readonly Float32Array[];
}

/** glCurrentPaletteMatrixOES and glLoadPaletteFromModelViewMatrixOES. */
export function installMatrixPalette(bridge: GraphicsBridge, current: () => FixedState): void {
  bridge.register("CurrentPaletteMatrixOES", (args) => {
    const index = args(0);
    if (index >= PALETTE_MATRICES) bridge.host.error(GL.InvalidValue);
    else current().matrices.paletteIndex = index;
  });
  bridge.register("LoadPaletteFromModelViewMatrixOES", () => {
    const { matrices } = current(),
      entry = matrices.palette[matrices.paletteIndex];
    if (entry) entry.value = matrices.modelView.value;
  });
}

const blend = (units: number, term: (component: string) => string): string =>
  Array.from({ length: units }, (_, unit) => term(COMPONENTS[unit] ?? "x")).join(" + ");
const entry = (component: string): string => `int(aMatrixIndex.${component} + 0.5)`;

/** Eye coordinates and normals as weighted sums over the palette, or of the modelview matrix. */
export function paletteShader(palette: PaletteDraw | null, lit: boolean) {
  if (!palette)
    return {
      declarations: "uniform mat4 uModelView;",
      eye: "uModelView * aPosition",
      normal: "uNormalMatrix * aNormal",
    };
  const { units } = palette;
  return {
    declarations: `attribute vec4 aWeight;
attribute vec4 aMatrixIndex;
uniform mat4 uPalette[${PALETTE_MATRICES}];
${lit ? `uniform mat3 uPaletteNormals[${PALETTE_MATRICES}];` : ""}`,
    eye: blend(units, (c) => `aWeight.${c} * (uPalette[${entry(c)}] * aPosition)`),
    normal: blend(units, (c) => `aWeight.${c} * (uPaletteNormals[${entry(c)}] * aNormal)`),
  };
}

function joined(matrices: readonly Float32Array[]): Float32Array {
  const size = matrices[0]?.length ?? 0,
    result = new Float32Array(size * matrices.length);
  for (const [index, matrix] of matrices.entries()) result.set(matrix, index * size);
  return result;
}
type Context = WebGLRenderingContext | WebGL2RenderingContext;
export class PaletteUniforms {
  private readonly matrices: WebGLUniformLocation | null;
  private readonly normals: WebGLUniformLocation | null;
  private uploaded: readonly Float32Array[] = [];
  constructor(gl: Context, program: WebGLProgram) {
    this.matrices = gl.getUniformLocation(program, "uPalette");
    this.normals = gl.getUniformLocation(program, "uPaletteNormals");
  }
  apply(gl: Context, { matrices }: PaletteDraw): void {
    if (matrices.every((matrix, index) => matrix === this.uploaded[index])) return;
    this.uploaded = matrices;
    gl.uniformMatrix4fv(this.matrices, false, joined(matrices));
    if (this.normals) gl.uniformMatrix3fv(this.normals, false, joined(matrices.map(normalMatrix)));
  }
}
