import { write32 } from "../../memory/guest-memory";
import { words4 } from "./arguments";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { writeString } from "./data";
import { HandleKind } from "./handles";

const VERTEX_SHADER = 0x8b31;
const FRAGMENT_SHADER = 0x8b30;
const PRECISION_FIRST = 0x8df0;
const PRECISION_LAST = 0x8df5;
const RANGE_WORDS = 2;

/** Shader source and precision queries, and the calls a binary-less implementation answers. */
export function installShaderQueries(host: GlesContext): void {
  host.bind("GetShaderSource", (a) => {
    const [handle, capacity, length, destination] = words4(a);
    if (!host.handles.is(handle, HandleKind.Shader)) return host.setError(Gles.InvalidValue);
    if ((capacity | 0) < 0) return host.setError(Gles.InvalidValue);
    const shader = host.handles.getShader(handle);
    if (shader)
      writeString(host.cpu, host.gl().getShaderSource(shader), capacity, length, destination);
    return undefined;
  });
  host.bind("GetShaderPrecisionFormat", (a) => {
    const [shaderType, precisionType, range, precision] = words4(a);
    if (shaderType !== VERTEX_SHADER && shaderType !== FRAGMENT_SHADER)
      return host.setError(Gles.InvalidEnum);
    if (precisionType < PRECISION_FIRST || precisionType > PRECISION_LAST)
      return host.setError(Gles.InvalidEnum);
    const format = host.gl().getShaderPrecisionFormat(shaderType, precisionType);
    if (!format) return host.setError(Gles.InvalidOperation);
    if (range) {
      write32(host.cpu, range, format.rangeMin);
      write32(host.cpu, range + Int32Array.BYTES_PER_ELEMENT * (RANGE_WORDS - 1), format.rangeMax);
    }
    if (precision) write32(host.cpu, precision, format.precision);
    return undefined;
  });
  host.bind("ReleaseShaderCompiler", () => undefined);
  // No binary format is supported, so every glShaderBinary call names an unsupported one.
  host.bind("ShaderBinary", () => host.setError(Gles.InvalidEnum));
}
