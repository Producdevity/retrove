import type { NodeState } from "./node-state";

/** Whether a node, by its name or class names, matches one component of a search. */
type Matcher = (node: NodeState) => boolean;
type Step =
  | { readonly kind: "self" }
  | { readonly kind: "parent" }
  | { readonly kind: "match"; readonly matches: Matcher; readonly recursive: boolean };
export interface Search {
  readonly fromRoot: boolean;
  readonly steps: readonly Step[];
}
/** The class names of a node, from its own class up to SKNode. */
export type ClassNames = (node: NodeState) => readonly string[];

const SPECIAL = /[\\^$.|?+()]/;
const WILDCARD = /[*[]/;

/** Reads a bracketed set such as `[a,b-d]`, whose commas separate its characters and ranges. */
function characterSet(source: string): string {
  const members = source.split(",").filter(Boolean);
  const escaped = members.map((member) => {
    const [first = "", dash, last] = member;
    return dash === "-" && last
      ? `${escapeInSet(first)}-${escapeInSet(last)}`
      : Array.from(member, escapeInSet).join("");
  });
  return `[${escaped.join("")}]`;
}
const escapeInSet = (character: string): string =>
  /[\\\]^-]/.test(character) ? `\\${character}` : character;

function pattern(component: string): RegExp {
  let result = "";
  for (let index = 0; index < component.length; index++) {
    const character = component.charAt(index);
    const end = character === "[" ? component.indexOf("]", index) : -1;
    if (end > index + 1) {
      result += characterSet(component.slice(index + 1, end));
      index = end;
    } else if (character === "*") result += ".*";
    else result += SPECIAL.test(character) || character === "[" ? `\\${character}` : character;
  }
  return new RegExp(`^${result}$`, "s");
}
function matcher(component: string, classNames: ClassNames): Matcher {
  if (!WILDCARD.test(component))
    return (node) => node.name === component || classNames(node).includes(component);
  // Only names: every class name ends in SKNode, so a pattern over those would match any node.
  const expression = pattern(component);
  return (node) => expression.test(node.name ?? "");
}

/**
 * Parses the search syntax of childNodeWithName:. A slash separates levels, two slashes search
 * every level below, and at the start of the string either one begins at the root of the tree.
 */
export function parseSearch(source: string, classNames: ClassNames): Search {
  const steps: Step[] = [];
  let recursive = false;
  const components = source.split("/");
  components.forEach((component, index) => {
    if (component === ".") steps.push({ kind: "self" });
    else if (component === "..") steps.push({ kind: "parent" });
    else if (component)
      steps.push({ kind: "match", matches: matcher(component, classNames), recursive });
    // An empty component between two slashes, or before the second of two leading ones.
    recursive = component === "" && index > 0;
  });
  return { fromRoot: source.startsWith("/"), steps };
}

function* descendants(node: NodeState): Generator<NodeState> {
  for (const child of node.children) {
    yield child;
    yield* descendants(child);
  }
}
function* follow(
  node: NodeState,
  steps: readonly Step[],
  index: number,
  atRoot: boolean,
): Generator<NodeState> {
  const step = steps[index];
  if (!step) {
    yield node;
    return;
  }
  if (step.kind === "self") yield* follow(node, steps, index + 1, false);
  else if (step.kind === "parent") {
    if (node.parent) yield* follow(node.parent, steps, index + 1, false);
  } else {
    if (step.recursive && atRoot && step.matches(node))
      yield* follow(node, steps, index + 1, false);
    for (const candidate of step.recursive ? descendants(node) : node.children)
      if (step.matches(candidate)) yield* follow(candidate, steps, index + 1, false);
  }
}
/** The nodes a search finds from `start`, each once, in tree order. */
export function* findNodes(start: NodeState, { fromRoot, steps }: Search): Generator<NodeState> {
  if (!steps.length) return;
  const seen = new Set<NodeState>();
  for (const node of follow(fromRoot ? start.root : start, steps, 0, fromRoot)) {
    if (seen.has(node)) continue;
    seen.add(node);
    yield node;
  }
}
