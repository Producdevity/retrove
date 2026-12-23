import { readString } from "../../memory/guest-memory";
import type { GraphicsContext } from "../gl-parameters";
import { float, Position, signed, words2 } from "./arguments";
import type { GlesContext } from "./context";
import { wordReader, type ViewType } from "./data";
import { installUniformQueries } from "./uniform-queries";

const NULL_LOCATION = 0xffffffff;
const Dimension = { Two: 2, Three: 3, Four: 4 } as const;
type Location = WebGLUniformLocation | null;
type VectorCall<T> = (gl: GraphicsContext, location: Location, data: T) => void;
type MatrixCall = (
  gl: GraphicsContext,
  location: Location,
  transpose: boolean,
  data: Float32Array,
) => void;

const FLOAT_VECTORS: readonly VectorCall<Float32Array>[] = [
  (gl, location, data) => gl.uniform1fv(location, data),
  (gl, location, data) => gl.uniform2fv(location, data),
  (gl, location, data) => gl.uniform3fv(location, data),
  (gl, location, data) => gl.uniform4fv(location, data),
];
const INTEGER_VECTORS: readonly VectorCall<Int32Array>[] = [
  (gl, location, data) => gl.uniform1iv(location, data),
  (gl, location, data) => gl.uniform2iv(location, data),
  (gl, location, data) => gl.uniform3iv(location, data),
  (gl, location, data) => gl.uniform4iv(location, data),
];
const MATRICES: readonly (readonly [number, MatrixCall])[] = [
  [
    Dimension.Two,
    (gl, location, transpose, data) => gl.uniformMatrix2fv(location, transpose, data),
  ],
  [
    Dimension.Three,
    (gl, location, transpose, data) => gl.uniformMatrix3fv(location, transpose, data),
  ],
  [
    Dimension.Four,
    (gl, location, transpose, data) => gl.uniformMatrix4fv(location, transpose, data),
  ],
];

function installVectors<T>(
  host: GlesContext,
  locate: (number: number) => Location,
  suffix: string,
  calls: readonly VectorCall<T>[],
  Type: ViewType<T>,
): void {
  const read = wordReader(host.cpu, Type);
  calls.forEach((call, index) => {
    const components = index + 1;
    host.bind(`Uniform${components}${suffix}v`, (a) => {
      call(host.gl(), locate(a(0)), read(a(Position.Third), a(1) * components));
    });
  });
}

/** Uniform locations are small guest integers that map to the driver's opaque handles. */
export function installUniforms(host: GlesContext): void {
  const locations = new Map<number, WebGLUniformLocation>();
  let next = 0;
  const locate = (number: number): Location => {
    if (number === NULL_LOCATION || number === -1) return null;
    const location = locations.get(number);
    if (!location) throw new Error("Unknown GLES uniform location " + number);
    return location;
  };
  installUniformQueries(host, (number) => locations.get(number));
  host.bind("GetUniformLocation", (a) => {
    const [program, name] = words2(a);
    const object = host.handles.getProgram(program);
    if (!object) throw new Error(`Invalid GLES object ${program}`);
    const location = host
      .gl()
      .getUniformLocation(object, host.shaders.driverName(object, readString(host.cpu, name)));
    if (location === null) return -1;
    const number = next++;
    locations.set(number, location);
    return number;
  });
  host.bind("Uniform1f", (a) => {
    host.gl().uniform1f(locate(a(0)), float(a(1)));
  });
  host.bind("Uniform2f", (a) => {
    host.gl().uniform2f(locate(a(0)), float(a(1)), float(a(Position.Third)));
  });
  host.bind("Uniform3f", (a) => {
    host
      .gl()
      .uniform3f(locate(a(0)), float(a(1)), float(a(Position.Third)), float(a(Position.Fourth)));
  });
  host.bind("Uniform4f", (a) => {
    host
      .gl()
      .uniform4f(
        locate(a(0)),
        float(a(1)),
        float(a(Position.Third)),
        float(a(Position.Fourth)),
        float(a(Position.Fifth)),
      );
  });
  host.bind("Uniform1i", (a) => {
    host.gl().uniform1i(locate(a(0)), signed(a(1)));
  });
  host.bind("Uniform2i", (a) => {
    host.gl().uniform2i(locate(a(0)), signed(a(1)), signed(a(Position.Third)));
  });
  host.bind("Uniform3i", (a) => {
    host
      .gl()
      .uniform3i(locate(a(0)), signed(a(1)), signed(a(Position.Third)), signed(a(Position.Fourth)));
  });
  host.bind("Uniform4i", (a) => {
    host
      .gl()
      .uniform4i(
        locate(a(0)),
        signed(a(1)),
        signed(a(Position.Third)),
        signed(a(Position.Fourth)),
        signed(a(Position.Fifth)),
      );
  });
  installVectors(host, locate, "f", FLOAT_VECTORS, Float32Array);
  installVectors(host, locate, "i", INTEGER_VECTORS, Int32Array);
  const read = wordReader(host.cpu, Float32Array);
  for (const [size, call] of MATRICES)
    host.bind(`UniformMatrix${size}fv`, (a) => {
      const transpose = Boolean(a(Position.Third));
      call(host.gl(), locate(a(0)), transpose, read(a(Position.Fourth), a(1) * size * size));
    });
}
