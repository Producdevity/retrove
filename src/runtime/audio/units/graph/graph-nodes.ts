import { write32 } from "../../../memory/guest-memory";
import { AudioStatus } from "../audio-state";
import { RIOC } from "../audio-stream";
import { componentAfter, componentDescription, isDecoder } from "../components";
import { disposeUnit } from "../open-unit";
import { openNode, updateGraph } from "./graph-lifecycle";
import { involves, outputNode, report, withNode } from "./graph-state";
import type { GraphCall, GraphNode } from "./graph-state";
import { INVALID_AUDIO_UNIT, NODE_NOT_FOUND, OUTPUT_NODE_ERROR } from "./graph-status";

const Add = { Description: 1, Out: 2 } as const;
const Indexed = { Index: 1, Out: 2 } as const;
const Info = { Description: 2, Unit: 3 } as const;

const addNode: GraphCall = (host, graph, args) => {
  const { cpu } = host.runtime,
    out = args(Add.Out);
  if (!args(Add.Description) || !out) return AudioStatus.Parameter;
  const component = componentAfter(cpu, 0, args(Add.Description));
  if (!component || isDecoder(component)) return INVALID_AUDIO_UNIT;
  if (component.subtype === RIOC && outputNode(graph)) return OUTPUT_NODE_ERROR;
  const node: GraphNode = { id: graph.nextNode++, component, unit: 0 };
  graph.nodes.set(node.id, node);
  if (graph.open) openNode(host, graph, node);
  write32(cpu, out, node.id);
  return 0;
};

const removeNode: GraphCall = (host, graph, args) =>
  withNode(graph, args(1), (node) => {
    if (graph.running && node === outputNode(graph)) return OUTPUT_NODE_ERROR;
    graph.interactions = graph.interactions.filter((entry) => !involves(entry, node.id));
    graph.nodes.delete(node.id);
    if (graph.initialized) {
      graph.removed.push(node);
      return 0;
    }
    disposeUnit(host.runtime, node.unit);
    return updateGraph(host, graph);
  });

const nodeInfo: GraphCall = ({ runtime }, graph, args) =>
  withNode(graph, args(1), (node) => {
    if (args(Info.Description))
      runtime.cpu.write(args(Info.Description), componentDescription(node.component));
    if (args(Info.Unit)) write32(runtime.cpu, args(Info.Unit), node.unit);
    return 0;
  });

export const nodeCalls: Record<string, GraphCall> = {
  _AUGraphAddNode: addNode,
  _AUGraphRemoveNode: removeNode,
  _AUGraphNodeInfo: nodeInfo,
  _AUGraphGetNodeCount: ({ runtime }, graph, args) =>
    report(args(1), () => write32(runtime.cpu, args(1), graph.nodes.size)),
  _AUGraphGetIndNode: ({ runtime }, graph, args) => {
    const node = [...graph.nodes.keys()][args(Indexed.Index)];
    if (node === undefined) return NODE_NOT_FOUND;
    return report(args(Indexed.Out), () => write32(runtime.cpu, args(Indexed.Out), node));
  },
};
