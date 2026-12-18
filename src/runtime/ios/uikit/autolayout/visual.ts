import { floatFromBits } from "../../abi/scalars";
import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { objectResult } from "../host";
import type { UiContext } from "../touch/context";
import { createConstraint, SUPERVIEW_PLACEHOLDER, type Constraint } from "./model";
import { FormatError, parseVisualFormat, type Operand, type ParsedFormat } from "./visual-format";

type Host = Pick<UiContext, "send" | "text" | "collections" | "kit">;

async function entries(host: Host, dictionary: number): Promise<Map<number, number>> {
  const found = new Map<number, number>();
  if (!dictionary) return found;
  const keys = objectResult(await host.send(dictionary, "allKeys"));
  for (const key of host.collections.items(keys))
    found.set(key, objectResult(await host.send(dictionary, "objectForKey:", [key])));
  return found;
}

async function metricValues(host: Host, dictionary: number): Promise<Map<string, number>> {
  const metrics = new Map<string, number>();
  for (const [key, number] of await entries(host, dictionary))
    metrics.set(host.text(key), floatFromBits(objectResult(await host.send(number, "floatValue"))));
  return metrics;
}

function resolve(
  operand: Operand | undefined,
  views: ReadonlyMap<string, number>,
  format: string,
): number {
  if (!operand) return 0;
  if ("superview" in operand) return SUPERVIEW_PLACEHOLDER;
  const view = views.get(operand.view);
  if (!view)
    throw new GuestRaise(
      ExceptionName.InvalidArgument,
      `Unable to parse constraint format: \n\t${format}\n\tUnknown view '${operand.view}'`,
    );
  return view;
}

/** NSLayoutConstraint's constraintsWithVisualFormat:options:metrics:views:. */
export async function visualConstraints(
  host: Host,
  format: string,
  options: number,
  metricsDictionary: number,
  viewsDictionary: number,
): Promise<Constraint[]> {
  const metrics = await metricValues(host, metricsDictionary);
  const views = new Map(
    [...(await entries(host, viewsDictionary))].map(([key, view]) => [host.text(key), view]),
  );
  let parsed: ParsedFormat;
  try {
    parsed = parseVisualFormat(format, options, metrics);
  } catch (error) {
    if (!(error instanceof FormatError)) throw error;
    throw new GuestRaise(
      ExceptionName.InvalidArgument,
      `Unable to parse constraint format: \n\t${format}\n\t${error.message}`,
    );
  }
  for (const name of parsed.views) resolve({ view: name }, views, format);
  return parsed.constraints.map((spec) => {
    let first = resolve(spec.first, views, format);
    let second = resolve(spec.second, views, format);
    const parentOf = (item: number): number => (item > 0 ? host.kit.data(item).parent : 0);
    if (first === SUPERVIEW_PLACEHOLDER && parentOf(second)) first = parentOf(second);
    if (second === SUPERVIEW_PLACEHOLDER && parentOf(first)) second = parentOf(first);
    return createConstraint(
      first,
      spec.firstAttribute,
      spec.relation,
      second,
      spec.secondAttribute,
      spec.multiplier,
      spec.constant,
      spec.priority,
    );
  });
}
