/** The selectors +[NSExpression expressionForFunction:arguments:] accepts and Retrove evaluates. */
export const FUNCTION_NAMES = [
  "abs:",
  "add:to:",
  "average:",
  "bitwiseAnd:with:",
  "bitwiseOr:with:",
  "bitwiseXor:with:",
  "castObject:toType:",
  "ceiling:",
  "count:",
  "distanceToLocation:fromLocation:",
  "divide:by:",
  "exp:",
  "floor:",
  "from:subtract:",
  "leftshift:by:",
  "ln:",
  "log:",
  "lowercase:",
  "max:",
  "median:",
  "min:",
  "mode:",
  "modulus:by:",
  "multiply:by:",
  "noindex:",
  "now",
  "objectFrom:withIndex:",
  "onesComplement:",
  "raise:toPower:",
  "rightshift:by:",
  "sqrt:",
  "stddev:",
  "sum:",
  "trunc:",
  "uppercase:",
] as const;
export type FunctionName = (typeof FUNCTION_NAMES)[number];
export const isFunctionName = (name: string): name is FunctionName =>
  FUNCTION_NAMES.some((candidate) => candidate === name);

/** The names a format string can call, such as "sum" or "now". */
export const FORMAT_FUNCTIONS: ReadonlyMap<string, FunctionName> = new Map(
  FUNCTION_NAMES.filter((name) => /^[a-z]+:?$/u.test(name)).map((name) => [
    name.replace(":", ""),
    name,
  ]),
);
