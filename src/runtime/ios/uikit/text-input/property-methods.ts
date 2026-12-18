import { Argument } from "../../objc/host";
import { objectResult } from "../host";
import { TextAttribute } from "../text/symbols";
import { TextClass, TextInputClass } from "./constants";
import type { InputContext } from "./context";
import type { ObjectKey } from "./state";

const UNDERLINE_SINGLE = 1;

/** The font and colour of a text input as an attributes dictionary. */
async function styling(c: InputContext, self: number): Promise<number> {
  const { host } = c;
  const font = objectResult(await host.send(self, "font"));
  const color =
    objectResult(await host.send(self, "textColor")) ||
    objectResult(await host.send(host.hostClass("UIColor", "NSObject"), "blackColor"));
  return c.dictionary([
    [TextAttribute.Font, font],
    [TextAttribute.ForegroundColor, color],
  ]);
}

/** An attributes property that copies what the app sets and has a computed default. */
function installAttributes(
  c: InputContext,
  getter: string,
  setter: string,
  key: ObjectKey,
  fallback: (self: number) => Promise<number>,
): void {
  const { host, states } = c;
  c.method(getter, async (self) => states.get(self).objects[key] || fallback(self));
  c.method(setter, async (self, args) => {
    const value = args(Argument.First);
    const copied = value ? objectResult(await host.send(value, "copy")) : 0;
    await states.hold(self, key, copied);
    if (copied) await host.release(copied);
  });
}

async function linkStyling(c: InputContext): Promise<number> {
  const { host } = c;
  const blue = objectResult(await host.send(host.hostClass("UIColor", "NSObject"), "blueColor"));
  const underline = objectResult(
    await host.send(host.hostClass("NSNumber", "NSObject"), "numberWithInt:", [UNDERLINE_SINGLE]),
  );
  return c.dictionary([
    [TextAttribute.ForegroundColor, blue],
    [TextAttribute.UnderlineStyle, underline],
  ]);
}

/** The properties of UITextInput and its traits that the app can set and read back. */
export function installPropertyMethods(c: InputContext): void {
  const { host, states, method } = c;
  method("textInputView", (self) => self);
  method("inputDelegate", (self) => states.get(self).delegate);
  method("setInputDelegate:", (self, args) => {
    states.get(self).delegate = args(Argument.First);
  });
  method("selectionAffinity", (self) => states.get(self).affinity);
  method("setSelectionAffinity:", (self, args) => {
    states.get(self).affinity = args(Argument.First) | 0;
  });
  for (const [getter, setter, key] of [
    ["allowsEditingTextAttributes", "setAllowsEditingTextAttributes:", "allowsEditing"],
    ["clearsOnInsertion", "setClearsOnInsertion:", "clearsOnInsertion"],
  ] as const) {
    method(getter, (self) => Number(states.get(self)[key]));
    method(setter, (self, args) => {
      states.get(self)[key] = Boolean(args(Argument.First));
    });
  }
  installAttributes(c, "typingAttributes", "setTypingAttributes:", "typingAttributes", (self) =>
    styling(c, self),
  );
  installAttributes(c, "markedTextStyle", "setMarkedTextStyle:", "markedTextStyle", async () => 0);
  method("textStylingAtPosition:inDirection:", (self, args) =>
    c.positions.offset(args(Argument.First)) === undefined ? 0 : styling(c, self),
  );
  method("baseWritingDirectionForPosition:inDirection:", (self) => states.get(self).direction);
  method("setBaseWritingDirection:forRange:", (self, args) => {
    if (c.positions.span(args(Argument.Second)))
      states.get(self).direction = args(Argument.First) | 0;
  });
  method("tokenizer", async (self) => {
    const state = states.get(self);
    if (!state.tokenizer) {
      const klass = host.hostClass(TextInputClass.Tokenizer, "NSObject");
      state.tokenizer = objectResult(
        await host.send(host.alloc(klass), "initWithTextInput:", [self]),
      );
    }
    return state.tokenizer;
  });
  if (c.target.kind === TextClass.Field)
    installAttributes(
      c,
      "defaultTextAttributes",
      "setDefaultTextAttributes:",
      "defaultTextAttributes",
      (self) => styling(c, self),
    );
  else
    installAttributes(c, "linkTextAttributes", "setLinkTextAttributes:", "linkTextAttributes", () =>
      linkStyling(c),
    );
}
