import { classPointer, type UiContext } from "../touch/context";

const CLASS = "UIKeyCommand";
const CREATORS = [
  ["keyCommandWithInput:modifierFlags:action:", ["input", "modifierFlags", "action"]],
  [
    "commandWithTitle:image:action:input:modifierFlags:propertyList:",
    ["title", "image", "action", "input", "modifierFlags", "propertyList"],
  ],
  [
    "commandWithTitle:image:action:input:modifierFlags:propertyList:alternates:",
    ["title", "image", "action", "input", "modifierFlags", "propertyList", "alternates"],
  ],
] as const;

const COPIED = new Set(["input", "title", "alternates"]);

/**
 * UIKeyCommand: the key, modifiers and action an app registers for a hardware keyboard. The
 * command is only a description here; the runtime has no hardware keyboard to match it against.
 */
export function installKeyCommands(ctx: UiContext): void {
  const { method, hostClass, stored, names } = ctx;
  hostClass(CLASS, "NSObject");
  stored.install(CLASS, [
    { kind: "object", name: "input", setters: [] },
    { kind: "word", name: "modifierFlags", setters: [] },
    { kind: "word", name: "action", setters: [] },
    { kind: "object", name: "title", copy: true },
    { kind: "object", name: "discoverabilityTitle", copy: true },
    { kind: "object", name: "image" },
    { kind: "object", name: "propertyList", setters: [] },
    { kind: "object", name: "alternates", setters: [] },
  ]);
  const keep = async (command: number, name: string, value: number, copy: boolean) => {
    if (!value || !copy) return stored.hold(command, name, value);
    const copied = Number(await ctx.send(value, "copy"));
    await stored.hold(command, name, copied);
    await ctx.releaseFromHost(copied);
  };
  method(CLASS, false, "init", (self) => self);
  method(CLASS, false, "initWithCoder:", (self) => self);
  method(CLASS, false, "dealloc", (self) => ctx.deallocObject(self));
  for (const [selector, fields] of CREATORS)
    method(CLASS, true, selector, async (_self, args) => {
      const command = ctx.autorelease(ctx.alloc(classPointer(names, CLASS)));
      for (const [index, field] of fields.entries()) {
        const value = args(index);
        if (field === "modifierFlags" || field === "action") stored.set(command, field, value);
        else await keep(command, field, value, COPIED.has(field));
      }
      return command;
    });
}
