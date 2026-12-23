export interface ShaderPair {
  readonly vertex: string;
  readonly fragment: string;
}

const VERSION_DIRECTIVE = "#version 300 es";
const FRAGMENT_OUTPUT = "fragColor";
/** The colour varyings ES 1.1 flat shading takes from the provoking vertex. */
const FLAT_VARYINGS: ReadonlySet<string> = new Set(["vColor", "vBackColor"]);

/** Translates the GLSL ES 1.00 sources of shader.ts to GLSL ES 3.00, with flat colour varyings. */
export function toGlsl300({ vertex, fragment }: ShaderPair): ShaderPair {
  const varyings = (source: string, direction: "in" | "out") =>
    source.replace(
      /\bvarying\s+((?:COORDINATE\s+)?\w+)\s+(\w+)\s*;/g,
      (_match, type: string, name: string) =>
        `${FLAT_VARYINGS.has(name) ? "flat " : ""}${direction} ${type} ${name};`,
    );
  const common = (source: string) => `${VERSION_DIRECTIVE}\n${source.trimStart()}`;
  return {
    vertex: common(varyings(vertex, "out").replace(/\battribute\b/g, "in")),
    fragment: common(
      varyings(fragment, "in")
        .replace(/\btexture2DProj\(/g, "textureProj(")
        .replace(/\btexture2D\(/g, "texture(")
        .replace(/\bgl_FragColor\b/g, FRAGMENT_OUTPUT)
        .replace(/precision mediump float;/, `$&\nout vec4 ${FRAGMENT_OUTPUT};`),
    ),
  };
}
