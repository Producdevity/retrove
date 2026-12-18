import { DataField } from "../../foundation/data";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument } from "../../objc/host";
import { objectResult } from "../host";
import type { UiContext } from "../touch/context";
import type { NibExternals } from "./instantiate";

const CLASS = "UINib";
const EXTERNAL_OBJECTS = "UINibExternalObjects";

type Source = { path: string } | { bytes: Uint8Array };

/** UINib: a nib that is read once and instantiated many times. */
export function installNibClass(ctx: UiContext): void {
  const sources = new Map<number, Source>(),
    { alloc, autorelease, collections } = ctx;
  const create = (klass: number, source: Source): number => {
    const nib = alloc(klass);
    sources.set(nib, source);
    return autorelease(nib);
  };
  const externals = async (options: number): Promise<NibExternals | undefined> => {
    if (!options) return undefined;
    const objects = objectResult(
      await ctx.send(options, "objectForKey:", [ctx.string(EXTERNAL_OBJECTS)]),
    );
    if (!objects) return undefined;
    const found = new Map<string, number>();
    for (const key of collections.items(objectResult(await ctx.send(objects, "allKeys")))) {
      const value = objectResult(await ctx.send(objects, "objectForKey:", [key]));
      if (value) found.set(ctx.text(key), value);
    }
    return found;
  };
  ctx.hostClass(CLASS, "NSObject");
  ctx.method(CLASS, true, "nibWithNibName:bundle:", async (self, args) => {
    const name = ctx.text(args(Argument.First)),
      path = await ctx.nibs().path(name, args(Argument.Second));
    if (!path)
      throw new GuestRaise(
        ExceptionName.InternalInconsistency,
        `Could not load NIB in bundle: '${ctx.ipa.bundlePath}' with name '${name}'`,
      );
    return create(self, { path });
  });
  ctx.method(CLASS, true, "nibWithData:bundle:", (self, args) => {
    const data = args(Argument.First);
    return create(self, {
      bytes: ctx.readBytes(ctx.read(data + DataField.Bytes), ctx.read(data + DataField.Length)),
    });
  });
  ctx.method(CLASS, false, "instantiateWithOwner:options:", async (self, args) => {
    const source = sources.get(self);
    if (!source)
      throw new GuestRaise(
        ExceptionName.InternalInconsistency,
        "UINib was not created by nibWithNibName:bundle:",
      );
    const owner = args(Argument.First),
      external = await externals(args(Argument.Second));
    return "path" in source
      ? ctx.nibs().file(source.path, owner, external)
      : ctx.nibs().load(source.bytes, owner, external);
  });
  ctx.method(CLASS, false, "dealloc", (self) => {
    sources.delete(self);
    ctx.destroy(self);
  });
}
