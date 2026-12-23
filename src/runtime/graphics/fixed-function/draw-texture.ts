import { floatFromBits, WORD_BYTES } from "../../ios/abi/scalars";
import type { GuestArguments } from "../../ios/objc/host";
import type { Quad } from "../gl-parameters";
import { applyCurrentValues, disableOthers } from "./array-bindings";
import { FIXED_SCALE, GL, type FixedHost, type GraphicsBridge } from "./host";
import { Attribute, drawAttributes, type FixedDrawState } from "./shader";
import type { FixedPrograms } from "./program";
import type { FixedState } from "./state";

const Argument = { X: 0, Y: 1, Z: 2, Width: 3, Height: 4, Count: 5 } as const;
const HALF_WORD_BITS = 16;
const NONE: ReadonlySet<number> = new Set();
interface Rectangle {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly width: number;
  readonly height: number;
}

/** A viewport of whole pixels around the rectangle; the guest's own does not clip it. */
function enclosing({ x, y, width, height }: Rectangle): Quad {
  const left = Math.floor(x),
    bottom = Math.floor(y);
  return [left, bottom, Math.ceil(x + width) - left, Math.ceil(y + height) - bottom];
}
/** Normalised device coordinates run from -1 to 1. */
const toDevice = (fraction: number): number => fraction + fraction - 1;
/** The corners in the normalised device coordinates of that viewport. */
function corners({ x, y, width, height }: Rectangle, [left, bottom, wide, high]: Quad): Quad {
  const across = (value: number) => toDevice((value - left) / wide),
    up = (value: number) => toDevice((value - bottom) / high);
  return [across(x), up(y), across(x + width), up(y + height)];
}
/** Each unit samples the crop rectangle of its texture, in texels. */
function crops(host: FixedHost, draw: FixedDrawState): (readonly [number, Quad])[] {
  return draw.textures.map(({ unit }) => {
    const { crop, width, height } = host.texture(unit),
      [left, bottom, across, up] = crop;
    return [unit, [left / width, bottom / height, across / width, up / height]];
  });
}

type Select = (state: FixedState, draw: FixedDrawState) => ReturnType<FixedPrograms["apply"]>;
function drawRectangle(
  bridge: GraphicsBridge,
  state: FixedState,
  select: Select,
  rectangle: Rectangle,
): void {
  const { host } = bridge;
  if (!(rectangle.width > 0 && rectangle.height > 0)) return host.error(GL.InvalidValue);
  const draw: FixedDrawState = {
    ...state.drawState(host, false),
    rectangle: true,
    lighting: null,
    palette: null,
    clipPlanes: [],
  };
  const gl = host.gl(),
    viewport = host.viewport(),
    area = enclosing(rectangle);
  disableOthers(bridge, [Attribute.Position]);
  applyCurrentValues(bridge, state, drawAttributes(draw), NONE);
  const program = select(state, draw);
  gl.uniform4f(program.location("uRectangle"), ...corners(rectangle, area));
  gl.uniform1f(program.location("uDepth"), toDevice(Math.max(0, Math.min(1, rectangle.z))));
  for (const [unit, crop] of crops(host, draw))
    gl.uniform4f(program.location(`uCrop${unit}`), ...crop);
  gl.viewport(...area);
  host.drawSquare();
  gl.viewport(...viewport);
  return undefined;
}

type Decode = (bits: number) => number;
const DECODINGS: readonly (readonly [string, number, Decode])[] = [
  ["s", Int16Array.BYTES_PER_ELEMENT, (bits) => (bits << HALF_WORD_BITS) >> HALF_WORD_BITS],
  ["i", WORD_BYTES, (bits) => bits | 0],
  ["x", WORD_BYTES, (bits) => (bits | 0) / FIXED_SCALE],
  ["f", WORD_BYTES, floatFromBits],
];

/** glDrawTex{s,i,x,f}[v]OES. */
export function installDrawTexture(
  bridge: GraphicsBridge,
  current: () => FixedState,
  select: Select,
): void {
  for (const [suffix, bytes, decode] of DECODINGS) {
    const draw = (args: GuestArguments) =>
      drawRectangle(bridge, current(), select, {
        x: decode(args(Argument.X)),
        y: decode(args(Argument.Y)),
        z: decode(args(Argument.Z)),
        width: decode(args(Argument.Width)),
        height: decode(args(Argument.Height)),
      });
    bridge.register(`DrawTex${suffix}OES`, draw);
    bridge.register(`DrawTex${suffix}vOES`, (args) => {
      const data = bridge.host.read(args(0), Argument.Count * bytes),
        view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      draw((index) =>
        bytes === WORD_BYTES
          ? view.getUint32(index * bytes, true)
          : view.getUint16(index * bytes, true),
      );
    });
  }
}
