import { graphicsService } from "../../graphics/remote/graphics-service";
import { serveExecution } from "./execution-core";
import type { WorkerPort } from "./protocol";

declare function postMessage(message: Parameters<WorkerPort["post"]>[0]): void;

const port: WorkerPort = {
  post: (message) => {
    postMessage(message);
  },
  listen: (handler) => {
    addEventListener("message", (event: MessageEvent<unknown>) => {
      handler(event.data);
    });
  },
};
serveExecution(port, graphicsService(port));
