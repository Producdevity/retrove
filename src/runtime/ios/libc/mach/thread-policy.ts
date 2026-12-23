import { read32, write32, type GuestMemory } from "../../../memory/guest-memory";
import { WORD_BYTES } from "../../abi/scalars";
import type { SystemImport } from "../system/types";
import { Kern } from "./constants";

const Set = { Thread: 0, Flavour: 1, Policy: 2, Count: 3 } as const;
const Get = { ...Set, Default: 4 } as const;
/** The flavours that change nothing here, with the words each has: all threads share one priority. */
const Flavour = { Extended: 1, TimeConstraint: 2, Precedence: 3 } as const;
const WORDS: Readonly<Record<number, number>> = {
  [Flavour.Extended]: 1,
  [Flavour.TimeConstraint]: 4,
  [Flavour.Precedence]: 1,
};

/** thread_policy_set and _get: a thread can share time and have a precedence, but no real-time deadline. */
export function threadPolicyImports(
  cpu: GuestMemory,
  threadOf: (port: number) => number | undefined,
): Record<string, SystemImport> {
  /** Thread, then flavour: the word last set. */
  const policies = new Map<string, number>();
  const key = (thread: number, flavour: number): string => `${thread}:${flavour}`;
  return {
    _thread_policy_set: (a) => {
      const thread = threadOf(a(Set.Thread)),
        flavour = a(Set.Flavour),
        words = WORDS[flavour];
      if (thread === undefined || words === undefined) return Kern.InvalidArgument;
      if (!a(Set.Policy) || a(Set.Count) < words) return Kern.InvalidArgument;
      if (flavour === Flavour.TimeConstraint) return Kern.NotSupported;
      policies.set(key(thread, flavour), read32(cpu, a(Set.Policy)));
      return 0;
    },
    _thread_policy_get: (a) => {
      const thread = threadOf(a(Get.Thread)),
        flavour = a(Get.Flavour),
        words = WORDS[flavour];
      if (thread === undefined || words === undefined) return Kern.InvalidArgument;
      if (read32(cpu, a(Get.Count)) < words) return Kern.InvalidArgument;
      const wanted = read32(cpu, a(Get.Default)) !== 0,
        set = wanted ? undefined : policies.get(key(thread, flavour));
      const first = set ?? Number(flavour === Flavour.Extended);
      for (let n = 0; n < words; n++) write32(cpu, a(Get.Policy) + n * WORD_BYTES, n ? 0 : first);
      write32(cpu, a(Get.Count), words);
      write32(cpu, a(Get.Default), Number(set === undefined));
      return 0;
    },
  };
}
