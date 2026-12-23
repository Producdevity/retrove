import { readString } from "../../memory/guest-memory";
import { signed, words4, words5 } from "./arguments";
import { Gles } from "./constants";
import type { GlesContext } from "./context";
import { sourceBytes, writeString } from "./data";
import { HandleKind } from "./handles";

const decoder = new TextDecoder();
const ObjectType = {
  Buffer: 0x9151,
  Shader: 0x8b48,
  Program: 0x8b40,
  VertexArray: 0x9154,
  Texture: 0x1702,
  Renderbuffer: 0x8d41,
  Framebuffer: 0x8d40,
  Query: 0x9153,
  Sync: 0x8a53,
  ProgramPipeline: 0x8a4f,
} as const;
/** EXT_debug_label object types; program pipelines are not implemented, so none exist. */
const LABEL_KINDS = new Map<number, HandleKind | null>([
  [ObjectType.Buffer, HandleKind.Buffer],
  [ObjectType.Shader, HandleKind.Shader],
  [ObjectType.Program, HandleKind.Program],
  [ObjectType.VertexArray, HandleKind.VertexArray],
  [ObjectType.Texture, HandleKind.Texture],
  [ObjectType.Renderbuffer, HandleKind.Renderbuffer],
  [ObjectType.Framebuffer, HandleKind.Framebuffer],
  [ObjectType.Query, HandleKind.Query],
  [ObjectType.Sync, HandleKind.Sync],
  [ObjectType.ProgramPipeline, null],
]);

/** EXT_debug_label and EXT_debug_marker: labels are kept for queries, markers have no effect. */
export function installDebugExtensions(host: GlesContext): void {
  const object = (type: number, name: number): boolean => {
    const kind = LABEL_KINDS.get(type);
    if (kind === undefined) {
      host.setError(Gles.InvalidEnum);
      return false;
    }
    if (!kind || !host.handles.is(name, kind)) {
      host.setError(Gles.InvalidOperation);
      return false;
    }
    return true;
  };
  host.bind("LabelObjectEXT", (a) => {
    const [type, name, length, label] = words4(a);
    if (!object(type, name)) return;
    if (!label) {
      host.handles.labels.delete(name);
      return;
    }
    if (signed(length) < 0) return host.setError(Gles.InvalidValue);
    host.handles.labels.set(
      name,
      length ? decoder.decode(sourceBytes(host.cpu, label, length)) : readString(host.cpu, label),
    );
  });
  host.bind("GetObjectLabelEXT", (a) => {
    const [type, name, capacity, lengthPointer, label] = words5(a);
    if (!object(type, name)) return;
    if (signed(capacity) < 0) return host.setError(Gles.InvalidValue);
    writeString(host.cpu, host.handles.labels.get(name) ?? "", capacity, lengthPointer, label);
  });
  for (const name of ["InsertEventMarkerEXT", "PushGroupMarkerEXT", "PopGroupMarkerEXT"])
    host.bind(name, () => undefined);
}
