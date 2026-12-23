import { isLibrarySymbol, searchedLibraries, type LinkedSymbol } from "../../cxx/library/names";
import { isRecord, requiredString } from "../../../domain/validation";
import { NOT_IN_REFERENCE } from "./reference-corrections";

/** A class's own selectors; `parent` is absent when a framework only adds a category to it. */
export interface ApiClass {
  readonly parent?: string | null;
  readonly instance: readonly string[];
  readonly class: readonly string[];
}
export interface ApiFramework {
  readonly name: string;
  readonly group: string;
  readonly classes: ReadonlyMap<string, ApiClass>;
  readonly functions: readonly string[];
  readonly constants: readonly string[];
}
/** The public API of one iOS version, from scripts/build-ios-api.py. */
export interface ApiReference {
  readonly ios: string;
  readonly frameworks: readonly ApiFramework[];
}
/** What Retrove's runtime provides, from its own import and class tables. */
export interface ApiSurface {
  readonly symbols: ReadonlySet<string>;
  readonly classes: ReadonlyMap<string, ApiClass>;
  /** What each guest library exports beyond `symbols`, by library name. */
  readonly libraries: ReadonlyMap<string, ReadonlySet<string>>;
}

function names(value: unknown, field: string): string[] {
  if (value === undefined || value === "") return [];
  return requiredString(value, field).split(" ");
}
function classes(value: unknown): Map<string, ApiClass> {
  if (!isRecord(value)) throw new Error("Invalid API classes.");
  return new Map(
    Object.entries(value).map(([name, entry]) => {
      if (!isRecord(entry)) throw new Error(`Invalid API class ${name}.`);
      const { parent } = entry;
      return [
        name,
        {
          ...(parent === undefined
            ? {}
            : { parent: parent === null ? null : requiredString(parent, "superclass") }),
          instance: names(entry["instance"], "instance methods"),
          class: names(entry["class"], "class methods"),
        },
      ];
    }),
  );
}

const NOTHING: ReadonlySet<string> = new Set();
/** Leaves out what the list has although iOS 7.1 does not. */
function corrected(framework: ApiFramework): ApiFramework {
  const wrong = NOT_IN_REFERENCE.get(framework.name) ?? NOTHING,
    right = (name: string) => !wrong.has(name);
  return {
    ...framework,
    classes: new Map(
      [...framework.classes].flatMap(([name, entry]) => {
        const instance = entry.instance.filter((selector) => right(`${name} -${selector}`)),
          own = entry.class.filter((selector) => right(`${name} +${selector}`));
        return right(name) ? [[name, { ...entry, instance, class: own }] as const] : [];
      }),
    ),
    functions: framework.functions.filter(right),
    constants: framework.constants.filter(right),
  };
}

export function parseReference(value: unknown): ApiReference {
  if (!isRecord(value) || !Array.isArray(value["frameworks"]))
    throw new Error("Invalid iOS API list.");
  return {
    ios: requiredString(value["ios"], "iOS version"),
    frameworks: value["frameworks"].map((entry: unknown) => {
      if (!isRecord(entry)) throw new Error("Invalid iOS framework.");
      return corrected({
        name: requiredString(entry["name"], "framework name"),
        group: requiredString(entry["group"], "framework group"),
        classes: classes(entry["classes"]),
        functions: names(entry["functions"], "functions"),
        constants: names(entry["constants"], "constants"),
      });
    }),
  };
}

function libraries(value: unknown): Map<string, ReadonlySet<string>> {
  if (value === undefined) return new Map();
  if (!isRecord(value)) throw new Error("Invalid guest library list.");
  return new Map(
    Object.entries(value).map(([name, exported]) => [name, new Set(names(exported, name))]),
  );
}

export function parseSurface(value: unknown): ApiSurface {
  if (!isRecord(value)) throw new Error("Invalid implemented API list.");
  return {
    symbols: new Set(names(value["symbols"], "symbols")),
    classes: classes(value["classes"]),
    libraries: libraries(value["libraries"]),
  };
}

/** Whether an app finds this symbol: in the runtime or in the guest library it links against. */
export function provides(surface: ApiSurface, symbol: LinkedSymbol): boolean {
  if (surface.symbols.has(symbol.name)) return true;
  return (
    isLibrarySymbol(symbol) &&
    searchedLibraries(symbol).some((name) => surface.libraries.get(name)?.has(symbol.name))
  );
}

/** Whether a message to this class or its instances reaches a Retrove method. */
export function responds(
  surface: ApiSurface,
  name: string,
  selector: string,
  onClass: boolean,
): boolean {
  let current: string | null | undefined = name;
  while (current) {
    const entry = surface.classes.get(current);
    if (!entry) return false;
    if ((onClass ? entry.class : entry.instance).includes(selector)) return true;
    current = entry.parent;
  }
  // A root metaclass inherits the root class's instance methods.
  return onClass && responds(surface, "NSObject", selector, false);
}
