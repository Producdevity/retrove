import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { HostBlocks } from "../../foundation/url-session/host-block";
import type { ObjcCore } from "../../objc/core";
import { Argument } from "../../objc/host";
import type { ServiceHost } from "../../services/host";
import type { ChangeCount } from "./document-state";
import { ChangeKind, DocumentState } from "./document-state";

const STATE_CHANGED = "UIDocumentStateChangedNotification";
const COCOA_ERRORS = "NSCocoaErrorDomain";
/** NSFileReadUnknownError and NSFileWriteUnknownError. */
const CocoaError = { Read: 256, Write: 512 } as const;
/** How long changes wait, so that a few of them make one save. Apple names no time. */
const AUTOSAVE_MS = 15_000;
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
  /** Stops the next autosave, while one waits. */
  cancel: (() => void) | undefined;
}
export type DocumentCore = Pick<ObjcCore, "memory" | "registry" | "guest" | "options">;

/** The open documents of an app, and how they are read and written. */
export class DocumentStore {
  readonly documents = new Map<number, Document>();
  readonly #blocks: HostBlocks;
  /** The completion block of the saves nobody asked for. */
  #ignored = 0;
  /** What is left for a later turn. */
  readonly #tasks: (() => Promise<void>)[] = [];
  constructor(
    readonly core: DocumentCore,
    readonly host: ServiceHost,
  ) {
    const { memory, guest, registry, options } = core;
    this.#blocks = new HostBlocks(
      {
        hostGate: options.hostGate,
        heap: { zero: memory.zero, free: (address) => guest.heap.free(address) },
        names: registry.names,
        write: memory.write,
      },
      "UIDocument block",
    );
    host.onBackground(() => this.#suspend());
  }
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
  /**
   * Runs `task` on a later turn and tells the completion block how it went. The app may release the
   * document and the other objects right after asking.
   */
  async finish(
    held: readonly number[],
    block: number,
    task: () => Promise<number | undefined>,
  ): Promise<void> {
    const { host } = this,
      objects = held.filter(Boolean).map((object) => host.retain(object));
    const copy = block ? await host.copyBlock(block) : 0;
    const run = async (): Promise<void> => {
      const index = this.#tasks.indexOf(run);
      if (index < 0) return;
      this.#tasks.splice(index, 1);
      try {
        const done = await task();
        if (copy) await host.callBlock(copy, done === undefined ? [] : [done]);
      } finally {
        if (copy) await host.releaseBlock(copy);
        for (const object of objects) await host.release(object);
      }
    };
    this.#tasks.push(run);
    host.later(run);
  }
  /** Closes a document once its autosave, which its class may override, has answered. */
  async close(self: number, block: number): Promise<void> {
    const { host } = this,
      copy = block ? await host.copyBlock(block) : 0;
    host.retain(self);
    const saved = this.#blocks.create(async (args) => {
      // Whoever calls the block still lets go of it afterwards.
      host.later(async () => this.#blocks.free(saved));
      try {
        await this.setState(self, this.get(self).state | DocumentState.Closed);
        this.follow(self);
        if (copy) await host.callBlock(copy, [args(Argument.Second)]);
      } finally {
        if (copy) await host.releaseBlock(copy);
        await host.release(self);
      }
    });
    await this.send(self, "autosaveWithCompletionHandler:", [saved]);
  }
  async #runTasks(): Promise<void> {
    for (const run of [...this.#tasks]) await run();
  }
  /** Writes everything unsaved before the app stops running. */
  async #suspend(): Promise<void> {
    await this.#runTasks();
    for (const self of [...this.documents.keys()]) await this.#autosave(self);
    await this.#runTasks();
  }
  /** Has an open document save itself, through the methods its class may override. */
  async #autosave(self: number): Promise<void> {
    const document = this.documents.get(self);
    if (!document || document.state & DocumentState.Closed) return;
    this.host.retain(self);
    try {
      if (!(await this.send(self, "hasUnsavedChanges"))) return;
      this.#ignored ||= this.#blocks.create(() => undefined);
      await this.send(self, "autosaveWithCompletionHandler:", [this.#ignored]);
    } finally {
      await this.host.release(self);
    }
  }
  /** Lets an autosave wait while there are changes. It does not keep the document alive. */
  follow(self: number): void {
    const document = this.documents.get(self);
    if (!document) return;
    if (!document.changes.changed || document.state & DocumentState.Closed) {
      document.cancel?.();
      document.cancel = undefined;
    } else
      document.cancel ??= this.host.delay(AUTOSAVE_MS, () => {
        document.cancel = undefined;
        return this.#autosave(self);
      });
  }
  async forget(self: number): Promise<void> {
    const document = this.documents.get(self);
    if (!document) return;
    this.documents.delete(self);
    document.cancel?.();
    await this.observe(self, document.undo, false);
    for (const held of [document.url, document.undo, document.modified])
      if (held) await this.host.release(held);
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
    this.follow(self);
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
