import { floatBits, floatFromBits, WORD_BYTES } from "../../abi/scalars";
import { type HostMethod, Argument } from "../../objc/host";
import { callImplementation } from "../../objc/registrars";
import { structureMethod } from "../host";
import { classPointer, type UiContext } from "../touch/context";
import { installDateEnvironment } from "./environment";
import { PickerBridge } from "./pickers";
import { installDateProperties } from "./properties";
import { CLASS, DEFAULT_HEIGHT, Frame, dateState, type DatePickerState } from "./state";

const CONTROL = "UIControl";
const FRAME_FIELDS = [Frame.X, Frame.Y, Frame.Width, Frame.Height];

/** UIDatePicker: a control that edits a date, a time or a countdown through a UIPickerView. */
export function installDatePickers(ctx: UiContext): void {
  const states = new Map<number, DatePickerState>(),
    calendars = new Map<number, number>(),
    bridge = new PickerBridge(ctx, states),
    method = (selector: string, body: HostMethod) => ctx.method(CLASS, false, selector, body);
  ctx.hostClass(CLASS, CONTROL);
  const inherited = ctx.lookup(classPointer(ctx.names, CLASS), "dealloc");
  const make = async (self: number, frame: readonly number[]): Promise<number> => {
    states.set(self, dateState());
    const width = frame[Frame.Width] || ctx.phoneScreen.width,
      height = frame[Frame.Height] || DEFAULT_HEIGHT;
    ctx.kit.setFrame(self, [frame[Frame.X] ?? 0, frame[Frame.Y] ?? 0, width, height]);
    await bridge.create(self, [0, 0, width, height]);
    return self;
  };
  method("init", (self) => make(self, []));
  method("initWithFrame:", (self, args) =>
    make(
      self,
      FRAME_FIELDS.map((index) => floatFromBits(args(index))),
    ),
  );
  bridge.install();
  installDateProperties(ctx, bridge, method);
  installDateEnvironment(ctx, bridge, calendars, method);
  ctx.method(
    CLASS,
    false,
    "sizeThatFits:",
    structureMethod((self, args, out) => {
      const width = floatFromBits(args(Argument.First)) || ctx.kit.data(self).bounds[Frame.Width];
      ctx.write(out, floatBits(width ?? 0));
      ctx.write(out + WORD_BYTES, floatBits(DEFAULT_HEIGHT));
    }),
  );
  method("dealloc", async (self, args) => {
    states.delete(self);
    const calendar = calendars.get(self);
    calendars.delete(self);
    if (calendar) await ctx.releaseFromHost(calendar);
    return callImplementation(inherited, self, args);
  });
}
