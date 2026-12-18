import { GL, type GraphicsBridge } from "./host";
import { Attribute } from "./shader";
import type { FixedState } from "./state";
import { encodeValues } from "./value-encoding";

const Pointer = {
  Vertex: 0x808e,
  Normal: 0x808f,
  Color: 0x8090,
  TextureCoordinate: 0x8092,
  PointSizeOES: 0x898c,
} as const;

function pointerAttribute(state: FixedState, name: number): number | undefined {
  switch (name) {
    case Pointer.Vertex:
      return Attribute.Position;
    case Pointer.Normal:
      return Attribute.Normal;
    case Pointer.Color:
      return Attribute.Color;
    case Pointer.TextureCoordinate:
      return Attribute.TextureStart + state.clientTexture;
    case Pointer.PointSizeOES:
      return Attribute.PointSize;
  }
  return undefined;
}

/** glGetPointerv: the guest address (or buffer offset) each array was last given. */
export function installPointerQueries(bridge: GraphicsBridge, current: () => FixedState): void {
  bridge.register("GetPointerv", (args) => {
    const state = current(),
      attribute = pointerAttribute(state, args(0));
    if (attribute === undefined) {
      bridge.host.error(GL.InvalidEnum);
      return;
    }
    bridge.host.write(
      args(1),
      encodeValues([state.arrays.get(attribute)?.pointer ?? 0], "integer"),
    );
  });
}
