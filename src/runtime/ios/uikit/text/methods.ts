import { WORD_BYTES, floatBits, floatFromBits } from "../../abi/scalars";
import type { GuestArguments } from "../../objc/host";
import { structureMethod, type UIKitHost } from "../host";
import { AttributedText } from "./attributed-model";
import { ATTRIBUTED } from "./attributed-tools";
import { StringOption, TextEngine, UNBOUNDED, type TextDrawingHost } from "./engine";

const STRING = "NSString";
const Field = { X: 0, Y: 1, Width: 2, Height: 3, RectOptions: 4 } as const;
const Size = { Width: 0, Height: 1, Options: 2 } as const;
const Argument = {
  Attributes: 2,
  PointAttributes: 2,
  RectAttributes: 4,
  BoundsAttributes: 3,
} as const;
const StringRect = { Options: 4, Attributes: 5 } as const;
const float = (args: GuestArguments, index: number) => floatFromBits(args(index));
const empty = () => new AttributedText({ retain: (pointer) => pointer });

function write(host: UIKitHost, destination: number, values: number[]): void {
  values.forEach((value, index) => host.write(destination + index * WORD_BYTES, floatBits(value)));
}

function installAttributed(host: UIKitHost, engine: TextEngine, deps: TextDrawingHost): void {
  const model = async (self: number) => (await deps.strings.source(self)) ?? empty();
  const structure = (
    selector: string,
    body: (self: number, args: GuestArguments) => Promise<number[]>,
  ) =>
    host.structure(
      ATTRIBUTED,
      false,
      selector,
      structureMethod(async (self, args, destination) =>
        write(host, destination, await body(self, args)),
      ),
    );
  structure("size", async (self) => {
    const measured = await engine.measure(
      await model(self),
      UNBOUNDED,
      UNBOUNDED,
      StringOption.LineFragmentOrigin,
    );
    return [measured.width, measured.height];
  });
  structure("boundingRectWithSize:options:context:", async (self, args) => {
    const measured = await engine.measure(
      await model(self),
      float(args, Size.Width),
      float(args, Size.Height),
      args(Size.Options),
    );
    return [0, 0, measured.width, measured.height];
  });
  host.method(ATTRIBUTED, false, "drawAtPoint:", async (self, args) =>
    engine.draw(
      await model(self),
      float(args, Field.X),
      float(args, Field.Y),
      UNBOUNDED,
      UNBOUNDED,
      0,
    ),
  );
  const rect = async (self: number, args: GuestArguments, options: number) =>
    engine.draw(
      await model(self),
      float(args, Field.X),
      float(args, Field.Y),
      float(args, Field.Width),
      float(args, Field.Height),
      options,
    );
  host.method(ATTRIBUTED, false, "drawInRect:", (self, args) =>
    rect(self, args, StringOption.LineFragmentOrigin),
  );
  host.method(ATTRIBUTED, false, "drawWithRect:options:context:", (self, args) =>
    rect(self, args, args(Field.RectOptions)),
  );
}

function installStrings(host: UIKitHost, engine: TextEngine, deps: TextDrawingHost): void {
  const on = async <T>(
    self: number,
    dictionary: number,
    use: (model: AttributedText) => Promise<T>,
  ) =>
    engine.withModel(
      host.text(self),
      dictionary ? await deps.strings.readAttributes(dictionary) : undefined,
      use,
    );
  const structure = (
    selector: string,
    body: (self: number, args: GuestArguments) => Promise<number[]>,
  ) =>
    host.structure(
      STRING,
      false,
      selector,
      structureMethod(async (self, args, destination) =>
        write(host, destination, await body(self, args)),
      ),
    );
  structure("sizeWithAttributes:", (self, args) =>
    on(self, args(0), async (model) => {
      const measured = await engine.measure(
        model,
        UNBOUNDED,
        UNBOUNDED,
        StringOption.LineFragmentOrigin,
      );
      return [measured.width, measured.height];
    }),
  );
  structure("boundingRectWithSize:options:attributes:context:", (self, args) =>
    on(self, args(Argument.BoundsAttributes), async (model) => {
      const measured = await engine.measure(
        model,
        float(args, Size.Width),
        float(args, Size.Height),
        args(Size.Options),
      );
      return [0, 0, measured.width, measured.height];
    }),
  );
  host.method(STRING, false, "drawAtPoint:withAttributes:", (self, args) =>
    on(self, args(Argument.PointAttributes), (model) =>
      engine.draw(model, float(args, Field.X), float(args, Field.Y), UNBOUNDED, UNBOUNDED, 0),
    ),
  );
  const rect = (self: number, args: GuestArguments, dictionary: number, options: number) =>
    on(self, dictionary, (model) =>
      engine.draw(
        model,
        float(args, Field.X),
        float(args, Field.Y),
        float(args, Field.Width),
        float(args, Field.Height),
        options,
      ),
    );
  host.method(STRING, false, "drawInRect:withAttributes:", (self, args) =>
    rect(self, args, args(Argument.RectAttributes), StringOption.LineFragmentOrigin),
  );
  host.method(STRING, false, "drawWithRect:options:attributes:context:", (self, args) =>
    rect(self, args, args(StringRect.Attributes), args(StringRect.Options)),
  );
}

/** Size, bounds and drawing selectors over attributed text and attribute dictionaries. */
export function installAttributedDrawing(deps: TextDrawingHost): void {
  const engine = new TextEngine(deps);
  installAttributed(deps.host, engine, deps);
  installStrings(deps.host, engine, deps);
}
