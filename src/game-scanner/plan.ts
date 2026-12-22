/** Units of work to add together, and the games that completes. */
export interface PlanStep {
  readonly add: readonly string[];
  readonly cost: number;
  readonly completes: readonly string[];
}
interface Candidate {
  readonly units: ReadonlySet<string>;
  readonly cost: number;
  readonly completes: readonly string[];
}

function covers(units: ReadonlySet<string>, needs: ReadonlySet<string>): boolean {
  if (needs.size > units.size) return false;
  for (const need of needs) if (!units.has(need)) return false;
  return true;
}
function without(units: ReadonlySet<string>, done: ReadonlySet<string>): ReadonlySet<string> {
  return new Set([...units].filter((unit) => !done.has(unit)));
}
/** More games per item of work first, then more games, then the first found. */
function isBetter(left: Candidate, right: Candidate): boolean {
  const rate =
    left.completes.length * right.cost - right.completes.length * left.cost ||
    left.completes.length - right.completes.length;
  return rate > 0;
}
function best(
  open: ReadonlyMap<string, ReadonlySet<string>>,
  cost: (unit: string) => number,
): Candidate | undefined {
  const tried = new Set<string>();
  let chosen: Candidate | undefined;
  for (const units of open.values()) {
    const key = [...units].sort().join("\n");
    if (tried.has(key)) continue;
    tried.add(key);
    const candidate = {
      units,
      cost: [...units].reduce((total, unit) => total + cost(unit), 0),
      completes: [...open].filter(([, needs]) => covers(units, needs)).map(([game]) => game),
    };
    if (!chosen || isBetter(candidate, chosen)) chosen = candidate;
  }
  return chosen;
}

/**
 * A greedy order of work. Each step takes everything one game still needs, choosing the game whose
 * needs complete the most games per item. Adding single units instead would complete nothing for
 * most of the way, since games rarely need only one.
 */
export function planWork(
  needs: ReadonlyMap<string, ReadonlySet<string>>,
  cost: (unit: string) => number,
): PlanStep[] {
  const steps: PlanStep[] = [];
  let open: ReadonlyMap<string, ReadonlySet<string>> = new Map(
    [...needs].filter(([, units]) => units.size > 0),
  );
  for (;;) {
    const step = best(open, cost);
    if (!step) return steps;
    steps.push({ add: [...step.units].sort(), cost: step.cost, completes: step.completes });
    open = new Map(
      [...open]
        .map(([game, units]) => [game, without(units, step.units)] as const)
        .filter(([, units]) => units.size > 0),
    );
  }
}
