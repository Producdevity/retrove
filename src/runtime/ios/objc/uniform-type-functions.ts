import {
  conformsTo,
  declarationOf,
  exportsType,
  descriptionOf,
  identifierForTag,
  identifiersForTag,
  preferredTag,
  typesEqual,
} from "../services/uniform-types";
import type { ObjcCore } from "./core";
import type { FoundationFrameworks } from "./foundation-frameworks";
import { Argument, type GuestArguments } from "./host";
import { pointerResult } from "./runtime-types";
import type { GuestFunctions } from "./runtime-functions";

/** The UTType functions of MobileCoreServices; the Create and Copy results are owned by the caller. */
export function uniformTypeFunctions(
  core: ObjcCore,
  frameworks: FoundationFrameworks,
): GuestFunctions {
  const { ownership, strings, messenger, registry } = core;
  const { foundation: objects, input } = frameworks;
  const text = (a: GuestArguments, index: number): string | undefined =>
    a(index) ? strings.text(a(index)) : undefined;
  const owned = (value: string | undefined): number =>
    value === undefined ? 0 : ownership.retain(strings.string(value));
  const both = (a: GuestArguments) => {
    const first = text(a, Argument.First),
      second = text(a, Argument.Second);
    return first === undefined || second === undefined ? undefined : ([first, second] as const);
  };
  return {
    _UTTypeCreatePreferredIdentifierForTag: (a: GuestArguments) => {
      const tag = both(a);
      return tag ? owned(identifierForTag(...tag, text(a, Argument.Third))) : 0;
    },
    _UTTypeCreateAllIdentifiersForTag: (a: GuestArguments) => {
      const tag = both(a);
      if (!tag) return 0;
      const identifiers = identifiersForTag(...tag, text(a, Argument.Third));
      return input.array(identifiers.map((identifier) => strings.string(identifier)));
    },
    _UTTypeCopyPreferredTagWithClass: (a: GuestArguments) => {
      const type = both(a);
      return type ? owned(preferredTag(...type)) : 0;
    },
    _UTTypeConformsTo: (a: GuestArguments) => {
      const types = both(a);
      return types && conformsTo(...types) ? 1 : 0;
    },
    _UTTypeEqual: (a: GuestArguments) => {
      const types = both(a);
      return types && typesEqual(...types) ? 1 : 0;
    },
    _UTTypeCopyDescription: (a: GuestArguments) => {
      const identifier = text(a, Argument.First);
      return identifier === undefined ? 0 : owned(descriptionOf(identifier));
    },
    _UTTypeCopyDeclaration: (a: GuestArguments) => {
      const identifier = text(a, Argument.First);
      const declaration = identifier === undefined ? undefined : declarationOf(identifier);
      return declaration ? ownership.retain(objects.property(declaration)) : 0;
    },
    _UTTypeCopyDeclaringBundleURL: async (a: GuestArguments) => {
      const identifier = text(a, Argument.First);
      if (identifier === undefined || !exportsType(core.ipa.info, identifier)) return 0;
      const bundle = pointerResult(
        await messenger.send(registry.names.get("NSBundle") ?? 0, "mainBundle"),
      );
      return ownership.retain(pointerResult(await messenger.send(bundle, "bundleURL")));
    },
  };
}
