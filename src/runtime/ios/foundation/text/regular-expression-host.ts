import { Argument, type GuestArguments } from "../../objc/host";
import { visitWithStop } from "../collections/members";
import type { FoundationContext } from "../host/types";
import { installDataDetector } from "./data-detector-host";
import { installTemplates } from "./regular-expression-templates";
import { escapeRegex } from "./regular-expression";
import { RegularExpressions, Search } from "./regular-expression-store";
import { installTextCheckingResults, writeRange } from "./text-checking-result";

const REGEX = "NSRegularExpression";

export function installRegularExpressions(ctx: FoundationContext): void {
  const { method, string, text } = ctx;
  ctx.hostClass(REGEX, "NSObject");
  const expressions = new RegularExpressions(ctx);
  installTextCheckingResults(ctx, expressions.results);
  installDataDetector(ctx, expressions);
  method(REGEX, true, "regularExpressionWithPattern:options:error:", (cls, args) => {
    const pointer = expressions.initialize(ctx.alloc(cls), args);
    return pointer ? ctx.autorelease(pointer) : 0;
  });
  method(REGEX, false, "initWithPattern:options:error:", (self, args) =>
    expressions.initialize(self, args),
  );
  method(REGEX, true, "escapedPatternForString:", (_, args) =>
    string(escapeRegex(text(args(Argument.First)))),
  );
  method(REGEX, false, "pattern", (self) => string(expressions.get(self).pattern));
  method(REGEX, false, "options", (self) => expressions.get(self).options);
  method(REGEX, false, "numberOfCaptureGroups", (self) => expressions.get(self).groups);
  method(REGEX, false, "matchesInString:options:range:", (self, args) =>
    ctx.autorelease(
      ctx.array(
        expressions.search(self, args).map((match) => expressions.createResult(self, match)),
      ),
    ),
  );
  method(REGEX, false, "firstMatchInString:options:range:", (self, args) => {
    const [first] = expressions.search(self, args);
    return first ? expressions.createResult(self, first) : 0;
  });
  method(
    REGEX,
    false,
    "numberOfMatchesInString:options:range:",
    (self, args) => expressions.search(self, args).length,
  );
  ctx.structureMethod(
    REGEX,
    false,
    "rangeOfFirstMatchInString:options:range:",
    Object.assign(
      (self: number, args: GuestArguments, destination: number) =>
        writeRange(ctx, destination, expressions.search(self, args)[0]?.captures[0]),
      { stret: true as const },
    ),
  );
  method(REGEX, false, "enumerateMatchesInString:options:range:usingBlock:", (self, args) =>
    visitWithStop(ctx, args(Search.Extra), expressions.search(self, args), (match) => [
      expressions.createResult(self, match),
      0,
    ]),
  );
  method(REGEX, false, "copy", ctx.retain);
  method(REGEX, false, "dealloc", (self) => expressions.forget(self));
  installTemplates(ctx, expressions);
}
