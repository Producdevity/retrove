import { graphicsService } from "../../graphics/remote/graphics-service";
import { serveExecution } from "./serve-execution";
import type { WorkerPort } from "./protocol";
import { TranslationMessage } from "./worker-translation";

declare function postMessage(message: Parameters<WorkerPort["post"]>[0]): void;

const port: WorkerPort = {
  post: (message) => {
    postMessage(message);
  },
  listen: (handler) => {
    addEventListener("message", (event: MessageEvent<unknown>) => {
      handler(event.data);
    });
    // A request that cannot be read is answered as a failed translation; a waiting thread then gets
    // its code from the main thread.
    addEventListener("messageerror", () => {
      handler({ type: TranslationMessage.Translate });
    });
  },
};
serveExecution(port, graphicsService(port));
