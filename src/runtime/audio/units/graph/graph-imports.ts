import { write32 } from "../../../memory/guest-memory";
import { floatWord } from "../../../ios/libc/float-words";
import { afterStop, AudioStatus } from "../audio-state";
import type { AudioImport, AudioRuntime } from "../audio-state";
import { interactionCalls } from "./graph-interactions";
import {
  closeGraph,
  initializeGraph,
  openGraph,
  startGraph,
  stopGraph,
  uninitializeGraph,
  updateGraph,
} from "./graph-lifecycle";
import { nodeCalls } from "./graph-nodes";
import { newGraph, outputUnit, report } from "./graph-state";
import type { Graph, GraphCall, GraphHost } from "./graph-state";

const Notify = { Proc: 1, Ref: 2 } as const;

const flag =
  (read: (graph: Graph) => boolean): GraphCall =>
  ({ runtime }, graph, args) =>
    report(args(1), () => runtime.cpu.write(args(1), Uint8Array.of(Number(read(graph)))));

const update: GraphCall = (host, graph, args) => {
  const finish = (status: number): number => {
    if (args(1)) host.runtime.cpu.write(args(1), Uint8Array.of(Number(!status)));
    return status;
  };
  const status = updateGraph(host, graph);
  return typeof status === "number" ? finish(status) : status.then(finish);
};

const addNotify: GraphCall = (host, graph, args) => {
  const [proc, ref] = [args(Notify.Proc), args(Notify.Ref)];
  if (!proc) return AudioStatus.Parameter;
  graph.notifies.push({ proc, ref });
  outputUnit(host, graph)?.notifies.push({ proc, ref });
  return 0;
};

const removeNotify: GraphCall = (host, graph, args) => {
  for (const holder of [graph, outputUnit(host, graph)])
    if (holder)
      holder.notifies = holder.notifies.filter(
        (entry) => entry.proc !== args(Notify.Proc) || entry.ref !== args(Notify.Ref),
      );
  return 0;
};

/** A call that ends the callbacks of the graph and waits for one on another thread. */
const ending =
  (call: GraphCall): GraphCall =>
  (host, graph, args) => {
    graph.running = false;
    return afterStop(host.runtime, outputUnit(host, graph), args(0), () => call(host, graph, args));
  };

const stateCalls: Record<string, GraphCall> = {
  _AUGraphOpen: openGraph,
  _AUGraphClose: ending(closeGraph),
  _AUGraphInitialize: initializeGraph,
  _AUGraphUninitialize: ending(uninitializeGraph),
  _AUGraphStart: startGraph,
  _AUGraphStop: ending(stopGraph),
  _AUGraphUpdate: update,
  _AUGraphIsOpen: flag((graph) => graph.open),
  _AUGraphIsInitialized: flag((graph) => graph.initialized),
  _AUGraphIsRunning: flag((graph) => graph.running),
  _AUGraphAddRenderNotify: addNotify,
  _AUGraphRemoveRenderNotify: removeNotify,
  _AUGraphGetCPULoad: (host, graph, args) =>
    report(args(1), () =>
      write32(host.runtime.cpu, args(1), floatWord(outputUnit(host, graph)?.load?.average ?? 0)),
    ),
  _AUGraphGetMaxCPULoad: (host, graph, args) =>
    report(args(1), () =>
      write32(
        host.runtime.cpu,
        args(1),
        floatWord(outputUnit(host, graph)?.load?.takeMaximum() ?? 0),
      ),
    ),
};

/** The AUGraph API, which builds and drives the audio units of `runtime`. */
export function graphImports(runtime: AudioRuntime): Record<string, AudioImport> {
  const host: GraphHost = { runtime, graphs: new Map() };
  const calls: Record<string, AudioImport> = {};
  for (const [name, call] of Object.entries({ ...nodeCalls, ...interactionCalls, ...stateCalls }))
    calls[name] = (args) => {
      const graph = host.graphs.get(args(0));
      return graph ? call(host, graph, args) : AudioStatus.Parameter;
    };
  return {
    ...calls,
    _NewAUGraph: (args) =>
      report(args(0), () => {
        const id = runtime.nextHandle++;
        host.graphs.set(id, newGraph());
        write32(runtime.cpu, args(0), id);
      }),
    _DisposeAUGraph: (args) => {
      const graph = host.graphs.get(args(0));
      if (!graph) return AudioStatus.Parameter;
      return ending(() => {
        host.graphs.delete(args(0));
        return closeGraph(host, graph);
      })(host, graph, args);
    },
  };
}
