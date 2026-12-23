import { WORD_BYTES } from "../../ios/abi/scalars";
import { words2 } from "./arguments";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { numericList, write64, writeNumber, type NumberKind } from "./data";
import { deviceParameter, deviceString } from "./device";
import { TextureTarget } from "./texture-state";

const QUERIES: readonly (readonly [string, NumberKind])[] = [
  ["GetIntegerv", "int"],
  ["GetFloatv", "float"],
  ["GetBooleanv", "boolean"],
  ["GetFixedv", "fixed"],
];

const State = {
  TextureBinding2D: 0x8069,
  TextureBindingCube: 0x8514,
  ColorClearValue: 0x0c22,
  BlendColor: 0x8005,
  DepthRange: 0x0b70,
  DepthClearValue: 0x0b73,
} as const;
/** State whose integer queries map [-1, 1] to the whole int range. */
const NORMALIZED: ReadonlySet<number> = new Set([
  State.ColorClearValue,
  State.BlendColor,
  State.DepthRange,
  State.DepthClearValue,
]);
const INT_MAX = 0x7fffffff;

function parameterAnswer(host: GlesContext, name: number): unknown {
  if (name === State.TextureBinding2D) return host.textures.name(TextureTarget.TwoD);
  if (name === State.TextureBindingCube) return host.textures.name(TextureTarget.CubeMap);
  if (name === Gles.Viewport) return host.currentViewport();
  const gl = host.gl();
  return deviceParameter(gl, host.currentAPI(), name) ?? gl.getParameter(name);
}

function elements(answer: unknown): unknown[] {
  const typed = numericList(answer);
  if (typed) return typed;
  return Array.isArray(answer) ? answer.map((entry: unknown) => entry) : [answer];
}

/** glGetString and the glGet*v queries, which answer with driver values or object names. */
export function installQueries(host: GlesContext): void {
  const strings = new Map<string, number>();
  host.bind("GetString", (a) => {
    const api = host.currentAPI(),
      name = a(0),
      key = `${api} ${name}`;
    const known = strings.get(key);
    if (known !== undefined) return known;
    const text = deviceString(host.gl(), api, name);
    if (text === undefined) {
      host.setError(Gles.InvalidEnum);
      return 0;
    }
    const address = host.heap.string(text);
    strings.set(key, address);
    return address;
  });
  const answers = (parameter: number): number[] =>
    elements(parameterAnswer(host, parameter)).map((value) =>
      value === null || typeof value === "object" ? host.handles.any(value) : Number(value),
    );
  host.bind("GetInteger64vAPPLE", (a) => {
    const [parameter, pointer] = words2(a);
    write64(host.cpu, pointer, answers(parameter).map(Math.round));
  });
  for (const [name, kind] of QUERIES) {
    const integers = kind === "int",
      width = kind === "boolean" ? 1 : WORD_BYTES;
    host.bind(name, (a) => {
      const [parameter, pointer] = words2(a),
        scale = integers && NORMALIZED.has(parameter) ? INT_MAX : 1;
      answers(parameter).forEach((value, index) => {
        const word = integers ? Math.round(value * scale) : value;
        writeNumber(host.cpu, pointer + width * index, word, kind);
      });
    });
  }
}
