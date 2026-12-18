import { Argument } from "../objc/host";
import { GeometryField, WORD_BYTES, floatBits, floatFromBits } from "../abi/scalars";
import type { Controls } from "./control-host";
import { structureMethod } from "./host";
import { inset, type Frame } from "./button-layout";
import { ROUNDED_RECT, type Buttons, type ButtonHost } from "./button-state";

const BUTTON_CLASS = "UIButton";
const Rect = [GeometryField.X, GeometryField.Y, GeometryField.Width, GeometryField.Height];
const writeFrame = (host: ButtonHost, destination: number, frame: readonly number[]) =>
  frame.forEach((value, index) => host.write(destination + index * WORD_BYTES, floatBits(value)));
const argumentFrame = (args: (index: number) => number): Frame => {
  const [x = 0, y = 0, width = 0, height = 0] = Rect.map((index) => floatFromBits(args(index)));
  return [x, y, width, height];
};

/** UIButton rect hooks, the title shadow offset and the shadow reversal flag. */
export function installButtonExtras(host: ButtonHost, buttons: Buttons, controls: Controls): void {
  const rects: readonly [string, (self: number, frame: Frame) => Promise<Frame>][] = [
    ["backgroundRectForBounds:", async (_self, frame) => frame],
    [
      "contentRectForBounds:",
      async (self, frame) => inset(frame, (await buttons.get(self)).insets.content),
    ],
    ["titleRectForContentRect:", async (self, frame) => (await buttons.frames(self, frame)).title],
    ["imageRectForContentRect:", async (self, frame) => (await buttons.frames(self, frame)).image],
  ];
  for (const [selector, compute] of rects)
    host.structure(
      BUTTON_CLASS,
      false,
      selector,
      structureMethod(async (self, args, destination) =>
        writeFrame(host, destination, await compute(self, argumentFrame(args))),
      ),
    );
  host.method(BUTTON_CLASS, false, "reversesTitleShadowWhenHighlighted", async (self) => {
    const state = await buttons.get(self);
    return Number(state.reversesShadow ?? state.kind === ROUNDED_RECT);
  });
  host.method(BUTTON_CLASS, false, "setReversesTitleShadowWhenHighlighted:", async (self, args) => {
    (await buttons.get(self)).reversesShadow = Boolean(args(Argument.First));
    controls.changed(self);
  });
  host.method(BUTTON_CLASS, false, "setTitleShadowOffset:", async (self, args) => {
    (await buttons.get(self)).shadowOffset = [
      floatFromBits(args(Argument.First)),
      floatFromBits(args(Argument.Second)),
    ];
    controls.changed(self);
  });
  host.structure(
    BUTTON_CLASS,
    false,
    "titleShadowOffset",
    structureMethod(async (self, _args, destination) =>
      writeFrame(host, destination, (await buttons.get(self)).shadowOffset ?? [0, 0]),
    ),
  );
}
