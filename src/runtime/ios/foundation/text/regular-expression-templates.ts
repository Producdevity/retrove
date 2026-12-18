import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import { escapeTemplate, expandTemplate, replaceMatches, shiftMatch } from "./regular-expression";
import { Search, type RegularExpressions } from "./regular-expression-store";

const REGEX = "NSRegularExpression";
const Replacement = { Result: 0, Text: 1, Offset: 2, Template: 3 } as const;

export function installTemplates(ctx: FoundationContext, expressions: RegularExpressions): void {
  const { method, string, text } = ctx;
  method(
    REGEX,
    false,
    "stringByReplacingMatchesInString:options:range:withTemplate:",
    (self, args) =>
      string(
        replaceMatches(
          text(args(Search.Text)),
          expressions.search(self, args),
          text(args(Search.Extra)),
        ),
      ),
  );
  method(REGEX, true, "escapedTemplateForString:", (_, args) =>
    string(escapeTemplate(text(args(Argument.First)))),
  );
  method(REGEX, false, "replaceMatchesInString:options:range:withTemplate:", async (self, args) => {
    const target = args(Search.Text),
      source = text(target),
      template = text(args(Search.Extra)),
      matches = expressions.search(self, args);
    for (const match of matches.toReversed()) {
      const [whole] = match.captures;
      if (whole)
        await ctx.send(target, "replaceCharactersInRange:withString:", [
          whole[0],
          whole[1],
          string(expandTemplate(template, source, match)),
        ]);
    }
    return matches.length;
  });
  method(REGEX, false, "replacementStringForResult:inString:offset:template:", (_, args) => {
    const match = { captures: expressions.results.get(args(Replacement.Result)).ranges };
    return string(
      expandTemplate(
        text(args(Replacement.Template)),
        text(args(Replacement.Text)),
        shiftMatch(match, args(Replacement.Offset) | 0),
      ),
    );
  });
}
