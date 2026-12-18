import { Argument } from "../../objc/host";
import { ExceptionName, GuestRaise } from "../exceptions";
import type { FoundationContext } from "../host/types";
import {
  MAX_PORT,
  decodePart,
  emptyParts,
  encodePart,
  isScheme,
  isValidEncoded,
  parseUrl,
  serializeUrl,
  type EncodedPart,
  type UrlParts,
} from "./model";

const COMPONENTS = "NSURLComponents";
const ENCODED_PARTS: readonly [EncodedPart, string][] = [
  ["user", "User"],
  ["password", "Password"],
  ["host", "Host"],
  ["path", "Path"],
  ["query", "Query"],
  ["fragment", "Fragment"],
];
const invalid = (selector: string, part: string): GuestRaise =>
  new GuestRaise(
    ExceptionName.InvalidArgument,
    `*** -[NSURLComponents ${selector}]: invalid characters in ${part} component`,
  );
interface Store {
  readonly components: Map<number, UrlParts>;
  parts(self: number): UrlParts;
  optional(value: string | undefined): number;
}
export function installUrlComponents(ctx: FoundationContext): void {
  ctx.hostClass(COMPONENTS, "NSObject");
  const components = new Map<number, UrlParts>();
  const store: Store = {
    components,
    parts: (self) => {
      let found = components.get(self);
      if (!found) {
        found = emptyParts();
        components.set(self, found);
      }
      return found;
    },
    optional: (value) => (value === undefined ? 0 : ctx.string(value)),
  };
  installConstructors(ctx, store);
  installAccessors(ctx, store);
  installPort(ctx, store);
  installOutput(ctx, store);
  installLifecycle(ctx, store);
}
function installConstructors(ctx: FoundationContext, store: Store): void {
  const { method, text, state } = ctx;
  const initialize = (self: number, source: string | undefined): number => {
    const parsed = source === undefined ? undefined : parseUrl(source);
    if (parsed) {
      store.components.set(self, parsed);
      return self;
    }
    ctx.destroy(self);
    return 0;
  };
  const urlText = (pointer: number): string | undefined => state.urls.get(pointer)?.href;
  method(COMPONENTS, false, "init", (self) => {
    store.parts(self);
    return self;
  });
  method(COMPONENTS, false, "initWithString:", (self, args) =>
    initialize(self, text(args(Argument.First))),
  );
  method(COMPONENTS, false, "initWithURL:resolvingAgainstBaseURL:", (self, args) =>
    initialize(self, urlText(args(Argument.First))),
  );
  method(COMPONENTS, true, "componentsWithString:", (cls, args) =>
    ctx.autorelease(initialize(ctx.alloc(cls), text(args(Argument.First)))),
  );
  method(COMPONENTS, true, "componentsWithURL:resolvingAgainstBaseURL:", (cls, args) =>
    ctx.autorelease(initialize(ctx.alloc(cls), urlText(args(Argument.First)))),
  );
}
function installAccessors(ctx: FoundationContext, store: Store): void {
  const { method, text } = ctx;
  const parts = (self: number): UrlParts => store.parts(self);
  const optional = (value: string | undefined): number => store.optional(value);
  const assign = (self: number, part: EncodedPart, value: string | undefined): void => {
    const target = parts(self);
    if (part === "path") target.path = value ?? "";
    else target[part] = value;
  };
  method(COMPONENTS, false, "scheme", (self) => optional(parts(self).scheme));
  method(COMPONENTS, false, "setScheme:", (self, args) => {
    const value = args(Argument.First) ? text(args(Argument.First)) : undefined;
    if (value !== undefined && !isScheme(value)) throw invalid("setScheme:", "scheme");
    parts(self).scheme = value;
  });
  for (const [part, name] of ENCODED_PARTS) {
    method(COMPONENTS, false, part, (self) => {
      const value = parts(self)[part];
      return part === "path" || value !== undefined ? optional(decodePart(value ?? "")) : 0;
    });
    method(COMPONENTS, false, `set${name}:`, (self, args) => {
      const value = args(Argument.First) ? encodePart(part, text(args(Argument.First))) : undefined;
      assign(self, part, value);
    });
    method(COMPONENTS, false, `percentEncoded${name}`, (self) => optional(parts(self)[part]));
    method(COMPONENTS, false, `setPercentEncoded${name}:`, (self, args) => {
      const value = args(Argument.First) ? text(args(Argument.First)) : undefined;
      if (value !== undefined && !isValidEncoded(part, value))
        throw invalid(`setPercentEncoded${name}:`, part);
      assign(self, part, value);
    });
  }
}
function installPort(ctx: FoundationContext, store: Store): void {
  const { method, state, h } = ctx;
  method(COMPONENTS, false, "port", (self) => {
    const { port } = store.parts(self);
    return port === undefined ? 0 : h.number(port);
  });
  method(COMPONENTS, false, "setPort:", (self, args) => {
    const pointer = args(Argument.First),
      value = pointer ? Number(state.numbers.get(pointer) ?? Number.NaN) : undefined;
    if (value !== undefined && !(Number.isInteger(value) && value >= 0 && value <= MAX_PORT))
      throw invalid("setPort:", "port");
    store.parts(self).port = value;
  });
}
function installOutput(ctx: FoundationContext, store: Store): void {
  const { method, state, h } = ctx;
  const make = (self: number, base?: URL): number => {
    const value = serializeUrl(store.parts(self));
    return value !== undefined && URL.canParse(value, base) ? h.url(new URL(value, base)) : 0;
  };
  method(COMPONENTS, false, "string", (self) => store.optional(serializeUrl(store.parts(self))));
  method(COMPONENTS, false, "URL", (self) => make(self));
  method(COMPONENTS, false, "URLRelativeToURL:", (self, args) =>
    make(self, state.urls.get(args(Argument.First))),
  );
}
function installLifecycle(ctx: FoundationContext, store: Store): void {
  const { method } = ctx;
  method(COMPONENTS, false, "dealloc", (self) => {
    store.components.delete(self);
    ctx.destroy(self);
  });
  for (const selector of ["copy", "copyWithZone:"])
    method(COMPONENTS, false, selector, (self) => {
      const copy = ctx.alloc(ctx.h.classPointer(COMPONENTS));
      store.components.set(copy, { ...store.parts(self) });
      return copy;
    });
  method(COMPONENTS, false, "isEqual:", (self, args) => {
    const other = store.components.get(args(Argument.First));
    return Number(other !== undefined && serializeUrl(store.parts(self)) === serializeUrl(other));
  });
  method(COMPONENTS, false, "hash", (self) => (serializeUrl(store.parts(self)) ?? "").length);
}
