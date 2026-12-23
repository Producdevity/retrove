import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import type { ObjcCore } from "../../objc/core";
import type { ServiceHost } from "../../services/host";
import type { ChangeCount } from "./document-state";
import { ChangeKind, DocumentState } from "./document-state";

const STATE_CHANGED = "UIDocumentStateChangedNotification";
const COCOA_ERRORS = "NSCocoaErrorDomain";
/** NSFileReadUnknownError and NSFileWriteUnknownError. */
const CocoaError = { Read: 256, Write: 512 } as const;
const YES = 1;
const NO = 0;
/** NSUndoManager's notifications and the change each one reports. */
export const UNDO_CHANGES = [
  ["NSUndoManagerDidCloseUndoGroupNotification", "_documentDidChange:", ChangeKind.Done],
  ["NSUndoManagerDidUndoChangeNotification", "_documentDidUndo:", ChangeKind.Undone],
  ["NSUndoManagerDidRedoChangeNotification", "_documentDidRedo:", ChangeKind.Redone],
] as const;

interface Document {
  readonly url: number;
  readonly changes: ChangeCount;
  state: number;
  undo: number;
  modified: number;
}
export type DocumentCore = Pick<ObjcCore, "memory" | "registry" | "guest">;

/** The open documents of an app, and how they are read and written. */
export class DocumentStore {
  readonly documents = new Map<number, Document>();
  constructor(
    readonly core: DocumentCore,
    readonly host: ServiceHost,
  ) {}
  get(self: number): Document {
    const document = this.documents.get(self);
    if (!document)
      throw new GuestRaise(ExceptionName.InvalidArgument, "A UIDocument needs initWithFileURL:.");
    return document;
  }
  async send(target: number, selector: string, args: number[] = []): Promise<number> {
    const result = await this.host.send(target, selector, args);
    return typeof result === "number" ? result : 0;
  }
  async setState(self: number, state: number): Promise<void> {
    const document = this.get(self);
    if (document.state === state) return;
    document.state = state;
    await this.host.post(STATE_CHANGED, self);
  }
  /** Runs a step that may fail through an NSError argument, whose place `run` receives. */
  async #failing(run: (error: number) => Promise<number>): Promise<{ ok: number; error: number }> {
    const { memory } = this.core,
      at = memory.zero(Uint32Array.BYTES_PER_ELEMENT);
    try {
      const ok = await run(at);
      return { ok, error: ok ? 0 : memory.read(at) };
    } finally {
      this.core.guest.heap.free(at);
    }
  }
  /** Runs `task` on a later turn and tells the completion block how it went. */
  async finish(block: number, task: () => Promise<number>): Promise<void> {
    const copy = block ? await this.host.copyBlock(block) : 0;
    this.host.later(async () => {
      const done = await task();
      if (!copy) return;
      await this.host.callBlock(copy, [done]);
      await this.host.releaseBlock(copy);
    });
  }
  /** Reads the file into the app's model; a failure goes to handleError:… and answers NO. */
  async read(self: number, url: number): Promise<number> {
    const { ok, error } = await this.#failing((at) =>
      this.send(self, "readFromURL:error:", [url, at]),
    );
    if (!ok) {
      await this.fail(self, error || this.host.error(CocoaError.Read, COCOA_ERRORS));
      return NO;
    }
    this.get(self).changes.clear();
    await this.#remember(self, url);
    return YES;
  }
  async fail(self: number, error: number): Promise<void> {
    await this.host.send(self, "handleError:userInteractionPermitted:", [error, YES]);
  }
  /** Keeps the file's modification date. */
  async #remember(self: number, url: number): Promise<void> {
    const { memory } = this.core,
      at = memory.zero(Uint32Array.BYTES_PER_ELEMENT);
    try {
      const key = this.host.string("NSURLContentModificationDateKey");
      await this.host.send(url, "getResourceValue:forKey:error:", [at, key, 0]);
      await this.send(self, "setFileModificationDate:", [memory.read(at)]);
    } finally {
      this.core.guest.heap.free(at);
    }
  }
  async save(self: number, url: number, operation: number): Promise<number> {
    const document = this.get(self),
      token = document.changes.token();
    const type = (await this.send(self, "savingFileType")) || 0;
    const { ok: contents, error: refused } = await this.#failing((at) =>
      this.send(self, "contentsForType:error:", [type, at]),
    );
    let error = refused;
    if (contents) {
      const written = await this.#failing((at) =>
        this.send(self, "writeContents:andAttributes:safelyToURL:forSaveOperation:error:", [
          contents,
          0,
          url,
          operation,
          at,
        ]),
      );
      if (written.ok) {
        document.changes.saved(token);
        await this.#remember(self, url);
        await this.setState(self, document.state & ~DocumentState.SavingError);
        return YES;
      }
      ({ error } = written);
    }
    await this.setState(self, document.state | DocumentState.SavingError);
    await this.fail(self, error || this.host.error(CocoaError.Write, COCOA_ERRORS));
    return NO;
  }
  async observe(self: number, manager: number, observing: boolean): Promise<void> {
    if (!manager) return;
    const { host, core } = this;
    const center = await this.send(host.classNamed("NSNotificationCenter"), "defaultCenter");
    for (const [name, action] of UNDO_CHANGES)
      if (observing)
        await host.send(center, "addObserver:selector:name:object:", [
          self,
          core.registry.selector(action),
          host.string(name),
          manager,
        ]);
      else
        await host.send(center, "removeObserver:name:object:", [self, host.string(name), manager]);
  }
}
