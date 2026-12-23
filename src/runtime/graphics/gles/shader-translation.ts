/** The shader stages, by their OpenGL ES enumerants. */
export const ShaderStage = { Fragment: 0x8b30, Vertex: 0x8b31 } as const;

/** GLSL ES 1.00 extensions of the emulated device that are core in GLSL ES 3.00. */
export const TRANSLATED_EXTENSIONS: readonly string[] = [
  "GL_OES_standard_derivatives",
  "GL_EXT_shader_texture_lod",
  "GL_EXT_shadow_samplers",
  "GL_EXT_draw_instanced",
];
const PREFIX = "rv_";
const LANGUAGE_VERSION = "100";
const INSTANCE_ID = "gl_InstanceID";
const INSTANCE_ID_EXT = "gl_InstanceIDEXT";
const FRAGMENT_COLOR = `${PREFIX}FragColor`;
const FRAGMENT_DATA = `${PREFIX}FragData`;

/** Names that GLSL ES 3.00 reserves or defines, but that a GLSL ES 1.00 shader may declare. */
const CLAIMED_NAMES: ReadonlySet<string> = new Set(
  [
    "layout centroid smooth case uint uvec2 uvec3 uvec4 coherent restrict readonly writeonly",
    "resource atomic_uint noperspective patch sample subroutine common partition active filter",
    "mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4 samplerCubeShadow",
    "sampler2DArray sampler2DArrayShadow isampler2D isampler3D isamplerCube isampler2DArray",
    "usampler2D usampler3D usamplerCube usampler2DArray image1D image2D image3D imageCube",
    "sinh cosh tanh asinh acosh atanh trunc round roundEven modf isnan isinf floatBitsToInt",
    "floatBitsToUint intBitsToFloat uintBitsToFloat packSnorm2x16 unpackSnorm2x16 packUnorm2x16",
    "unpackUnorm2x16 packHalf2x16 unpackHalf2x16 outerProduct transpose determinant inverse",
    "textureSize texture textureProj textureLod textureOffset texelFetch texelFetchOffset",
    "textureProjOffset textureLodOffset textureProjLod textureProjLodOffset textureGrad",
    "textureGradOffset textureProjGrad textureProjGradOffset",
  ]
    .join(" ")
    .split(" "),
);
const SHARED_WORDS: readonly (readonly [string, string])[] = [
  ["attribute", "in"],
  ["texture2D", "texture"],
  ["texture2DProj", "textureProj"],
  ["texture2DLod", "textureLod"],
  ["texture2DProjLod", "textureProjLod"],
  ["textureCube", "texture"],
  ["textureCubeLod", "textureLod"],
  ["texture2DLodEXT", "textureLod"],
  ["texture2DProjLodEXT", "textureProjLod"],
  ["textureCubeLodEXT", "textureLod"],
  ["texture2DGradEXT", "textureGrad"],
  ["texture2DProjGradEXT", "textureProjGrad"],
  ["textureCubeGradEXT", "textureGrad"],
  ["shadow2DEXT", "texture"],
  ["shadow2DProjEXT", "textureProj"],
  [INSTANCE_ID_EXT, INSTANCE_ID],
  ["gl_FragColor", FRAGMENT_COLOR],
  ["gl_FragData", FRAGMENT_DATA],
  ["__VERSION__", LANGUAGE_VERSION],
  ...TRANSLATED_EXTENSIONS.map((name) => [name, PREFIX + name] as const),
  ...Array.from(CLAIMED_NAMES, (name) => [name, PREFIX + name] as const),
];
const VERTEX_WORDS: ReadonlyMap<string, string> = new Map([...SHARED_WORDS, ["varying", "out"]]);
const FRAGMENT_WORDS: ReadonlyMap<string, string> = new Map([...SHARED_WORDS, ["varying", "in"]]);
const WORD = /\b[A-Za-z_]\w*/g;
const EXTENSION_LINE = /^[ \t]*#[ \t]*extension[ \t]+(\w+)[ \t]*:[ \t]*(\w+)[^\n]*/gm;
const VERSION_LINE = /^([ \t]*)#[ \t]*version[^\n]*/m;
/** GLSL ES 3.00 takes `invariant` on a fragment shader's outputs only. */
const FRAGMENT_INVARIANCE =
  /^[ \t]*#[ \t]*pragma[ \t]+STDGL[ \t]+invariant[^\n]*|\binvariant\s+(?=varying\b)|\binvariant\s+[\w\s,]+;/gm;

const replaceWords = (source: string, words: ReadonlyMap<string, string>): string =>
  source.replace(WORD, (word) => words.get(word) ?? word);

/** Whether a WebGL 2 context can compile the shader only as GLSL ES 3.00. */
export const needsTranslation = (source: string): boolean =>
  TRANSLATED_EXTENSIONS.some((name) => source.includes(name));

/** A GLSL ES 1.00 shader as GLSL ES 3.00, with its line numbers unchanged. */
export function translateShader(stage: number, source: string): string {
  const fragment = stage === ShaderStage.Fragment;
  const plain = (fragment ? source.replace(FRAGMENT_INVARIANCE, "") : source)
    .replace(VERSION_LINE, "")
    .replace(EXTENSION_LINE, (line, name: string, behavior: string) =>
      behavior === "require" && !TRANSLATED_EXTENSIONS.includes(name) ? line : "",
    );
  const output = source.includes("gl_FragData") ? `${FRAGMENT_DATA}[1]` : FRAGMENT_COLOR;
  return [
    "#version 300 es",
    ...TRANSLATED_EXTENSIONS.map((name) => `#define ${PREFIX}${name} 1`),
    ...(source.includes("sampler2DShadow") ? ["precision mediump sampler2DShadow;"] : []),
    ...(fragment ? [`out mediump vec4 ${output};`] : []),
    "#line 1",
    replaceWords(plain, fragment ? FRAGMENT_WORDS : VERTEX_WORDS),
  ].join("\n");
}

/** The name a uniform or attribute of the guest's shader has in its translation. */
export const translatedName = (name: string): string =>
  name.replace(WORD, (word) => (CLAIMED_NAMES.has(word) ? PREFIX + word : word));
/** The guest's name for a uniform or attribute of a translated shader. */
export const originalName = (name: string): string =>
  name === INSTANCE_ID
    ? INSTANCE_ID_EXT
    : name.replace(WORD, (word) =>
        word.startsWith(PREFIX) && CLAIMED_NAMES.has(word.slice(PREFIX.length))
          ? word.slice(PREFIX.length)
          : word,
      );
