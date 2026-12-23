import { write32 } from "../../memory/guest-memory";
import { words3 } from "./arguments";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { numeric, writeNumber, type NumberKind } from "./data";

const VertexAttrib = {
  Enabled: 0x8622,
  Size: 0x8623,
  Stride: 0x8624,
  Type: 0x8625,
  Current: 0x8626,
  Normalized: 0x886a,
  BufferBinding: 0x889f,
  Divisor: 0x88fe,
} as const;
const MAX_VERTEX_ATTRIBS = 0x8869;
const POINTER_NAME = 0x8645;
const CURRENT_COMPONENTS = 4;

function bufferName(host: GlesContext, binding: unknown): number {
  return typeof binding === "object" ? host.handles.any(binding) : 0;
}
/** What the driver and the host-staged client arrays together say about one attribute. */
function attributeValues(
  host: GlesContext,
  index: number,
  name: number,
): readonly number[] | undefined {
  const gl = host.gl();
  const client = host.vertex.clientArrays.get(index);
  switch (name) {
    case VertexAttrib.Enabled:
      return [Number(host.vertex.enabled.has(index))];
    case VertexAttrib.Size:
      return [client?.size ?? numeric(gl.getVertexAttrib(index, name))];
    case VertexAttrib.Stride:
      return [client?.stride ?? numeric(gl.getVertexAttrib(index, name))];
    case VertexAttrib.Type: {
      const type = client?.type ?? numeric(gl.getVertexAttrib(index, name));
      return [type === Gles.HalfFloat ? Gles.HalfFloatOes : type];
    }
    case VertexAttrib.Normalized:
      return [client ? Number(client.normalized) : numeric(gl.getVertexAttrib(index, name))];
    case VertexAttrib.BufferBinding:
      return [client ? client.buffer : bufferName(host, gl.getVertexAttrib(index, name))];
    case VertexAttrib.Divisor:
      return [host.vertex.divisors.get(index) ?? 0];
    case VertexAttrib.Current: {
      const value: unknown = gl.getVertexAttrib(index, name);
      return value instanceof Float32Array ? Array.from(value) : undefined;
    }
    default:
      return undefined;
  }
}

/** glGetVertexAttrib{f,i}v and glGetVertexAttribPointerv. */
export function installAttributeQueries(host: GlesContext): void {
  const maxAttributes = () => numeric(host.gl().getParameter(MAX_VERTEX_ATTRIBS));
  for (const [suffix, kind] of [
    ["f", "float"],
    ["i", "int"],
  ] as const satisfies readonly (readonly [string, NumberKind])[])
    host.bind(`GetVertexAttrib${suffix}v`, (a) => {
      const [index, name, pointer] = words3(a);
      if (index >= maxAttributes()) return host.setError(Gles.InvalidValue);
      const values = attributeValues(host, index, name);
      if (!values) return host.setError(Gles.InvalidEnum);
      values
        .slice(0, CURRENT_COMPONENTS)
        .forEach((value, position) =>
          writeNumber(
            host.cpu,
            pointer + position * Int32Array.BYTES_PER_ELEMENT,
            kind === "int" ? Math.round(value) : value,
            kind,
          ),
        );
      return undefined;
    });
  host.bind("GetVertexAttribPointerv", (a) => {
    const [index, name, pointer] = words3(a);
    if (index >= maxAttributes()) return host.setError(Gles.InvalidValue);
    if (name !== POINTER_NAME) return host.setError(Gles.InvalidEnum);
    const client = host.vertex.clientArrays.get(index);
    const offset = client ? client.pointer : numeric(host.gl().getVertexAttribOffset(index, name));
    write32(host.cpu, pointer, offset);
    return undefined;
  });
}
