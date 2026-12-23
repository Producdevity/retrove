import { AudioStatus } from "../audio-state";
import type { AudioResult, AudioRuntime, OutputUnit } from "../audio-state";
import { RIOC } from "../audio-stream";
import type { AudioComponent } from "../components";
import type { GuestArguments } from "../../../ios/objc/host";
import { NODE_NOT_FOUND } from "./graph-status";

export interface GraphNode {
  readonly id: number;
  readonly component: AudioComponent;
  /** The AudioUnit handle, or 0 while the graph is closed. */
  unit: number;
}
export interface NodeOutput {
  readonly node: number;
  readonly output: number;
}
/** What feeds one input of a node: another node, or a guest callback. */
export interface Interaction {
  readonly node: number;
  readonly input: number;
  readonly source: NodeOutput | { readonly proc: number; readonly ref: number };
}
export interface Graph {
  readonly nodes: Map<number, GraphNode>;
  nextNode: number;
  /** The interactions the app asked for, and those its audio units already use. */
  interactions: Interaction[];
  applied: Interaction[];
  /** Nodes that left the graph while it was initialized; their units go at the next update. */
  removed: GraphNode[];
  open: boolean;
  initialized: boolean;
  running: boolean;
  notifies: { proc: number; ref: number }[];
}
export interface GraphHost {
  readonly runtime: AudioRuntime;
  readonly graphs: Map<number, Graph>;
}
export type GraphCall = (
  host: GraphHost,
  graph: Graph,
  args: GuestArguments,
) => AudioResult | Promise<AudioResult>;

export const newGraph = (): Graph => ({
  nodes: new Map(),
  nextNode: 1,
  interactions: [],
  applied: [],
  removed: [],
  open: false,
  initialized: false,
  running: false,
  notifies: [],
});

export const outputNode = (graph: Graph): GraphNode | undefined =>
  [...graph.nodes.values()].find((node) => node.component.subtype === RIOC);

export function outputUnit({ runtime }: GraphHost, graph: Graph): OutputUnit | undefined {
  const node = outputNode(graph);
  return node && runtime.units.get(node.unit);
}

export const involves = (interaction: Interaction, node: number): boolean =>
  interaction.node === node || ("node" in interaction.source && interaction.source.node === node);

export function withNode(
  graph: Graph,
  id: number,
  action: (node: GraphNode) => number | Promise<number>,
): number | Promise<number> {
  const node = graph.nodes.get(id);
  return node ? action(node) : NODE_NOT_FOUND;
}

/** Writes through an out pointer that must not be null. */
export function report(pointer: number, write: () => void): number {
  if (!pointer) return AudioStatus.Parameter;
  write();
  return 0;
}
