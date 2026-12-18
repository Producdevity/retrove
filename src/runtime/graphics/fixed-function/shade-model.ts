import type { DiagnosticSink } from "../../ios/libc/files/types";
import { GL, type GraphicsBridge } from "./host";

interface ShadeTarget {
  shadeModel: number;
}

/** glShadeModel: GL_FLAT or GL_SMOOTH. */
export function installShadeModel(bridge: GraphicsBridge, current: () => ShadeTarget): void {
  bridge.register("ShadeModel", (args) => {
    const mode = args(0);
    if (mode === GL.Flat || mode === GL.Smooth) current().shadeModel = mode;
    else bridge.host.error(GL.InvalidEnum);
  });
}

/** Flat varyings need GLSL ES 3.00, which only a WebGL 2 context compiles. */
export function flatShadingSupported(gl: object): boolean {
  return typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
}

/** The model a draw really uses: flat falls back to smooth without flat varyings. */
export function drawnShadeModel(shadeModel: number, flatSupported: boolean): number {
  return flatSupported ? shadeModel : GL.Smooth;
}

/** WebGL 1 has no flat varyings, so flat shading draws smooth; reported once. */
export class ShadeModelWarnings {
  private reported = false;
  constructor(private readonly diagnostic: DiagnosticSink | undefined) {}
  check(shadeModel: number, flatSupported: boolean): void {
    if (drawnShadeModel(shadeModel, flatSupported) === shadeModel || this.reported) return;
    this.reported = true;
    this.diagnostic?.(
      "warn",
      "graphics",
      "OpenGL ES 1 flat shading needs WebGL 2; drawing as GL_SMOOTH",
    );
  }
}
