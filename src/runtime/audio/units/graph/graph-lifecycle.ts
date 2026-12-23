import { AudioStatus, stopSources } from "../audio-state";
import { setInputSource } from "../connections";
import type { InputSource } from "../mixer/mixer-state";
import { disposeUnit, openUnit, uninitializeUnit } from "../open-unit";
import { changeRunning, initializeOutput, startOutput } from "../output-unit";
import { RenderLoad } from "../render-load";
import { involves, outputNode, outputUnit } from "./graph-state";
import type { Graph, GraphHost, GraphNode, Interaction } from "./graph-state";
import { NODE_NOT_FOUND, OUTPUT_NODE_ERROR } from "./graph-status";

function apply(host: GraphHost, graph: Graph, interaction: Interaction): number {
  const node = graph.nodes.get(interaction.node),
    { source } = interaction;
  if (!node) return NODE_NOT_FOUND;
  let input: InputSource;
  if ("proc" in source) input = source;
  else {
    const origin = graph.nodes.get(source.node);
    if (!origin) return NODE_NOT_FOUND;
    input = { unit: origin.unit, bus: source.output };
  }
  return setInputSource(host.runtime, node.unit, interaction.input, input);
}

/** Makes the audio units use the interactions of the graph; stops at the first error. */
function applyInteractions(host: GraphHost, graph: Graph): number {
  for (const old of graph.applied.filter((entry) => !graph.interactions.includes(entry))) {
    const node = graph.nodes.get(old.node);
    if (node) setInputSource(host.runtime, node.unit, old.input, null);
    graph.applied = graph.applied.filter((entry) => entry !== old);
  }
  for (const node of graph.removed.splice(0)) disposeUnit(host.runtime, node.unit);
  for (const added of graph.interactions.filter((entry) => !graph.applied.includes(entry))) {
    const status = apply(host, graph, added);
    if (status) return status;
    graph.applied.push(added);
  }
  return 0;
}

/** Initializes every unit that takes part in an interaction, as AUGraphInitialize promises. */
function initializeInvolved(host: GraphHost, graph: Graph): number {
  const { units, mixers } = host.runtime;
  for (const node of graph.nodes.values()) {
    if (!graph.applied.some((entry) => involves(entry, node.id))) continue;
    const mixer = mixers.get(node.unit),
      output = units.get(node.unit);
    if (mixer) mixer.initialized = true;
    const status = output?.source ? initializeOutput(host.runtime, output) : 0;
    if (status) return status;
  }
  return 0;
}

function startOutputNode(host: GraphHost, graph: Graph): number | Promise<number> {
  const node = outputNode(graph),
    unit = outputUnit(host, graph);
  return node && unit?.work && !unit.started
    ? changeRunning(host.runtime, node.unit, unit, () => startOutput(host.runtime, unit))
    : 0;
}

/** Applies pending edits: at once while the graph is not initialized, else for AUGraphUpdate. */
export function updateGraph(host: GraphHost, graph: Graph): number | Promise<number> {
  if (!graph.open) return 0;
  const status = applyInteractions(host, graph);
  if (status || !graph.initialized) return status;
  return initializeInvolved(host, graph) || (graph.running ? startOutputNode(host, graph) : 0);
}

export function openNode(host: GraphHost, graph: Graph, node: GraphNode): void {
  node.unit = openUnit(host.runtime, node.component);
  const output = host.runtime.units.get(node.unit);
  if (!output) return;
  output.load = new RenderLoad();
  output.notifies = [...graph.notifies];
}

export function openGraph(host: GraphHost, graph: Graph): number {
  if (graph.open) return 0;
  graph.open = true;
  for (const node of graph.nodes.values()) openNode(host, graph, node);
  // An input the app adds after opening may still be missing here; initialization reports it then.
  applyInteractions(host, graph);
  return 0;
}

export function initializeGraph(host: GraphHost, graph: Graph): number {
  if (!graph.open) return AudioStatus.Uninitialized;
  if (graph.initialized) return 0;
  // The formats of connected units may have changed since they were connected.
  graph.applied = [];
  const status = applyInteractions(host, graph) || initializeInvolved(host, graph);
  graph.initialized = !status;
  return status;
}

export function startGraph(host: GraphHost, graph: Graph): number | Promise<number> {
  if (!graph.initialized) return AudioStatus.Uninitialized;
  if (!outputNode(graph)) return OUTPUT_NODE_ERROR;
  if (graph.running) return 0;
  graph.running = true;
  outputUnit(host, graph)?.load?.reset();
  return startOutputNode(host, graph);
}

export function stopGraph(host: GraphHost, graph: Graph): number | Promise<number> {
  const node = outputNode(graph),
    unit = outputUnit(host, graph);
  graph.running = false;
  if (!node || !unit) return 0;
  return changeRunning(host.runtime, node.unit, unit, () => {
    stopSources(unit);
    return 0;
  });
}

export async function uninitializeGraph(host: GraphHost, graph: Graph): Promise<number> {
  await stopGraph(host, graph);
  for (const node of graph.nodes.values()) uninitializeUnit(host.runtime, node.unit);
  graph.initialized = false;
  return 0;
}

export async function closeGraph(host: GraphHost, graph: Graph): Promise<number> {
  await uninitializeGraph(host, graph);
  for (const node of [...graph.nodes.values(), ...graph.removed.splice(0)]) {
    disposeUnit(host.runtime, node.unit);
    node.unit = 0;
  }
  graph.applied = [];
  graph.open = false;
  return 0;
}
