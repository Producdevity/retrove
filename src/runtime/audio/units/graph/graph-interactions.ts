import { read32, write32 } from "../../../memory/guest-memory";
import { AudioStatus } from "../audio-state";
import { RIOC } from "../audio-stream";
import { updateGraph } from "./graph-lifecycle";
import { involves, report, withNode } from "./graph-state";
import type { Graph, GraphCall, GraphHost, Interaction } from "./graph-state";
import { INVALID_CONNECTION, NODE_NOT_FOUND } from "./graph-status";

const WORD_BYTES = 4;
/** sizeof(AUNodeInteraction): the type, then a union of four words. */
const INTERACTION_WORDS = 5;
/** kAUNodeInteraction_Connection and kAUNodeInteraction_InputCallback. */
const Kind = { Connection: 1, Callback: 2 } as const;
const Connect = { Source: 1, Output: 2, Node: 3, Input: 4 } as const;
const Callback = { Node: 1, Input: 2, Struct: 3 } as const;
const Query = { Out: 2 } as const;
const List = { Count: 2, Out: 3 } as const;

function interactionBytes({ node, input, source }: Interaction): Uint8Array {
  const bytes = new Uint8Array(INTERACTION_WORDS * WORD_BYTES),
    view = new DataView(bytes.buffer);
  const words =
    "proc" in source
      ? [Kind.Callback, node, input, source.proc, source.ref]
      : [Kind.Connection, source.node, source.output, node, input];
  for (const [index, word] of words.entries()) view.setUint32(index * WORD_BYTES, word, true);
  return bytes;
}

/** Whether audio from `node` already reaches `source`, so that connecting them would make a loop. */
function reaches(graph: Graph, node: number, source: number): boolean {
  return (
    node === source ||
    graph.interactions.some(
      (entry) =>
        "node" in entry.source && entry.source.node === node && reaches(graph, entry.node, source),
    )
  );
}

/** Makes `interaction` the only one of its input, and applies it unless the graph is initialized. */
function edit(host: GraphHost, graph: Graph, interaction: Interaction): number | Promise<number> {
  const before = graph.interactions;
  graph.interactions = [
    ...before.filter(
      (entry) => entry.node !== interaction.node || entry.input !== interaction.input,
    ),
    interaction,
  ];
  if (graph.initialized) return 0;
  const status = updateGraph(host, graph);
  if (status) graph.interactions = before;
  return status;
}

const connect: GraphCall = (host, graph, args) => {
  const source = graph.nodes.get(args(Connect.Source)),
    output = args(Connect.Output),
    node = graph.nodes.get(args(Connect.Node));
  if (!source || !node) return NODE_NOT_FOUND;
  const taken = graph.interactions.some(
    (entry) =>
      "node" in entry.source &&
      entry.source.node === source.id &&
      (entry.node !== node.id || entry.input !== args(Connect.Input)),
  );
  if (
    output !== 0 ||
    taken ||
    source.component.subtype === RIOC ||
    reaches(graph, node.id, source.id)
  )
    return INVALID_CONNECTION;
  return edit(host, graph, {
    node: node.id,
    input: args(Connect.Input),
    source: { node: source.id, output },
  });
};

const setCallback: GraphCall = (host, graph, args) =>
  withNode(graph, args(Callback.Node), (node) => {
    const pointer = args(Callback.Struct),
      input = args(Callback.Input);
    if (!pointer) return AudioStatus.Parameter;
    const proc = read32(host.runtime.cpu, pointer),
      ref = read32(host.runtime.cpu, pointer + WORD_BYTES);
    return proc
      ? edit(host, graph, { node: node.id, input, source: { proc, ref } })
      : AudioStatus.Parameter;
  });

const disconnect: GraphCall = (host, graph, args) =>
  withNode(graph, args(Callback.Node), (node) => {
    const old = graph.interactions.find(
      (entry) => entry.node === node.id && entry.input === args(Callback.Input),
    );
    if (!old) return INVALID_CONNECTION;
    graph.interactions = graph.interactions.filter((entry) => entry !== old);
    return graph.initialized ? 0 : updateGraph(host, graph);
  });

const nodeInteractions: GraphCall = ({ runtime }, graph, args) =>
  withNode(graph, args(1), (node) => {
    const { cpu } = runtime,
      count = args(List.Count),
      out = args(List.Out);
    if (!count || !out) return AudioStatus.Parameter;
    const found = graph.interactions
      .filter((entry) => involves(entry, node.id))
      .slice(0, read32(cpu, count));
    for (const [index, entry] of found.entries())
      cpu.write(out + index * INTERACTION_WORDS * WORD_BYTES, interactionBytes(entry));
    write32(cpu, count, found.length);
    return 0;
  });

export const interactionCalls: Record<string, GraphCall> = {
  _AUGraphConnectNodeInput: connect,
  _AUGraphSetNodeInputCallback: setCallback,
  _AUGraphDisconnectNodeInput: disconnect,
  _AUGraphClearConnections: (host, graph) => {
    graph.interactions = [];
    return graph.initialized ? 0 : updateGraph(host, graph);
  },
  _AUGraphGetNumberOfInteractions: ({ runtime }, graph, args) =>
    report(args(1), () => write32(runtime.cpu, args(1), graph.interactions.length)),
  _AUGraphGetInteractionInfo: ({ runtime }, graph, args) => {
    const interaction = graph.interactions[args(1)];
    if (!interaction) return AudioStatus.Parameter;
    return report(args(Query.Out), () =>
      runtime.cpu.write(args(Query.Out), interactionBytes(interaction)),
    );
  },
  _AUGraphCountNodeInteractions: ({ runtime }, graph, args) =>
    withNode(graph, args(1), (node) =>
      report(args(Query.Out), () =>
        write32(
          runtime.cpu,
          args(Query.Out),
          graph.interactions.filter((entry) => involves(entry, node.id)).length,
        ),
      ),
    ),
  _AUGraphGetNodeInteractions: nodeInteractions,
};
