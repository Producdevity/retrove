import { readFile } from "node:fs/promises";
import {
  parseReference,
  parseSurface,
  type ApiReference,
  type ApiSurface,
} from "../runtime/ios/coverage/api";
import { ReferenceIndex } from "../runtime/ios/coverage/reference-index";

const COVERAGE = "../runtime/ios/coverage/";

/** The public iOS API and what Retrove provides of it. */
export interface ApiLists {
  readonly reference: ApiReference;
  readonly surface: ApiSurface;
  readonly index: ReferenceIndex;
  /** Every function and constant in the reference. */
  readonly listed: ReadonlySet<string>;
}
async function json(name: string): Promise<unknown> {
  return JSON.parse(await readFile(new URL(COVERAGE + name, import.meta.url), "utf8"));
}
export function apiLists(reference: ApiReference, surface: ApiSurface): ApiLists {
  return {
    reference,
    surface,
    index: new ReferenceIndex(reference),
    listed: new Set(
      reference.frameworks.flatMap(({ functions, constants }) => [...functions, ...constants]),
    ),
  };
}
export async function loadApiLists(): Promise<ApiLists> {
  const [reference, surface] = await Promise.all([
    json("ios-api.json"),
    json("implemented-api.json"),
  ]);
  return apiLists(parseReference(reference), parseSurface(surface));
}
