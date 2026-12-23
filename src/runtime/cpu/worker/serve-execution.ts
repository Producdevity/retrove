import type { WorkerGraphics } from "../../graphics/remote/graphics-owner";
import { ExecutionThread } from "./execution-core";
import { ExecutionMessage, isToWorker, type WorkerPort } from "./protocol";
import { translationRequest } from "./worker-translation";

const WAKE = { type: ExecutionMessage.Wake } as const;

/** The GL owner on this worker, if the main thread moved its WebGL context here. */
export interface GraphicsService {
  /** Handles a graphics message; false when the message is not one. */
  receive(message: unknown): boolean;
  readonly owner: WorkerGraphics | undefined;
}

/** Serves one execution worker: each start message runs a thread; code replies feed the running one. */
export function serveExecution(port: WorkerPort, graphics?: GraphicsService): void {
  let thread: ExecutionThread | undefined;
  port.listen((message) => {
    const request = translationRequest(message);
    if (request) {
      thread?.translate(request.job, port);
      return;
    }
    if (graphics?.receive(message) || !isToWorker(message)) return;
    if (message.type === ExecutionMessage.Code) {
      thread?.receive(message);
      return;
    }
    const current = new ExecutionThread(
      message,
      () => graphics?.owner,
      () => port.post(WAKE),
    );
    thread = current;
    const ended = (): void => {
      // An idle worker keeps no code of its last thread.
      if (thread === current) thread = undefined;
    };
    current
      .run()
      .catch((error: unknown) => {
        port.post({ type: ExecutionMessage.Failed, message: String(error) });
      })
      .finally(ended);
  });
}
