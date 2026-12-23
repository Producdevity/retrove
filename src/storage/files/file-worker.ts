import { FileMessage, isFileRequest, type FileResponse } from "./protocol";
import { SyncFiles, type SyncDirectory } from "./sync-files";

declare function postMessage(message: FileResponse, transfer: Transferable[]): void;
declare const navigator: {
  readonly storage?: { getDirectory?(): Promise<SyncDirectory> };
};

const storage = navigator.storage;
const supported =
  storage !== undefined &&
  "getDirectory" in storage &&
  typeof FileSystemFileHandle !== "undefined" &&
  "createSyncAccessHandle" in FileSystemFileHandle.prototype;
const files = new SyncFiles(
  async () => {
    if (!storage?.getDirectory) throw new Error("File storage is unavailable in this browser.");
    return storage.getDirectory();
  },
  (message, transfer) => postMessage(message, transfer),
);
globalThis.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (isFileRequest(event.data)) void files.receive(event.data);
});
// Browsers show createSyncAccessHandle only to workers, so the page cannot look for it.
postMessage({ type: FileMessage.Ready, supported }, []);
