import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { idleMethods } from "../../frameworks/helpers";
import { Argument, type HostMethod } from "../../objc/host";
import { identifierForTag, TagClass } from "../../services/uniform-types";
import { ChangeCount, ChangeKind, DocumentState } from "./document-state";
import { UNDO_CHANGES, type DocumentStore } from "./document-store";

const CLASS = "UIDocument";
const ANY_DATA = "public.data";
/** UIDocumentSaveForOverwriting. */
const OVERWRITING = 1;
/** NSDataWritingAtomic. */
const ATOMIC = 1;
const YES = 1;
const NO = 0;

/**
 * UIDocument: the app turns its model into data and back, and this reads, writes and tracks what
 * is unsaved. Files are read and written in turn, as nothing else shares the app's container.
 */
export class Documents {
  constructor(private readonly store: DocumentStore) {}
  #method(selector: string, body: HostMethod): void {
    this.store.host.method(CLASS, false, selector, body);
  }
  install(): void {
    this.store.host.hostClass(CLASS, "NSObject");
    this.#installLifetime();
    this.#installReading();
    this.#installWriting();
    this.#installChanges();
    this.#installPresenter();
  }
  #installLifetime(): void {
    const { host } = this.store;
    this.#method("initWithFileURL:", (self, args) => {
      const url = args(Argument.First);
      if (!url)
        throw new GuestRaise(ExceptionName.InvalidArgument, "A document must have a file URL.");
      this.store.documents.set(self, {
        url: host.retain(url),
        changes: new ChangeCount(),
        state: DocumentState.Closed,
        undo: 0,
        modified: 0,
        cancel: undefined,
      });
      return self;
    });
    this.#method("fileURL", (self) => this.store.get(self).url);
    this.#method("localizedName", async (self) =>
      this.store.send(
        await this.store.send(this.store.get(self).url, "lastPathComponent"),
        "stringByDeletingPathExtension",
      ),
    );
    this.#method("documentState", (self) => this.store.get(self).state);
    this.#method("dealloc", async (self) => {
      await this.store.forget(self);
      host.destroy(self);
    });
    for (const [selector, change] of [
      ["disableEditing", (state: number) => state | DocumentState.EditingDisabled],
      ["enableEditing", (state: number) => state & ~DocumentState.EditingDisabled],
    ] as const)
      this.#method(selector, (self) =>
        this.store.setState(self, change(this.store.get(self).state)),
      );
    this.#method("fileModificationDate", (self) => this.store.get(self).modified);
    this.#method("setFileModificationDate:", async (self, args) => {
      const document = this.store.get(self),
        old = document.modified,
        date = args(Argument.First);
      document.modified = date ? host.retain(date) : 0;
      if (old) await host.release(old);
    });
    this.#method("performAsynchronousFileAccessUsingBlock:", (self, args) =>
      this.store.finish([self], args(Argument.First), () => Promise.resolve(undefined)),
    );
  }
  #installReading(): void {
    const { host } = this.store;
    this.#method("fileType", async (self) => {
      const extension = await this.store.send(this.store.get(self).url, "pathExtension"),
        text = extension ? host.text(extension) : "";
      return host.string(text ? identifierForTag(TagClass.FilenameExtension, text) : ANY_DATA);
    });
    this.#method("openWithCompletionHandler:", (self, args) =>
      this.store.finish([self], args(Argument.First), async () => {
        const done = await this.store.read(self, this.store.get(self).url);
        if (done) await this.store.setState(self, DocumentState.Normal);
        return done;
      }),
    );
    this.#method("revertToContentsOfURL:completionHandler:", (self, args) => {
      const url = args(Argument.First);
      return this.store.finish([self, url], args(Argument.Second), () =>
        this.store.read(self, url),
      );
    });
    this.#method("readFromURL:error:", async (self, args) => {
      const data = await this.store.send(
        host.classNamed("NSData"),
        "dataWithContentsOfURL:options:error:",
        [args(Argument.First), 0, args(Argument.Second)],
      );
      if (!data) return NO;
      const type = await this.store.send(self, "fileType");
      return this.store.send(self, "loadFromContents:ofType:error:", [
        data,
        type,
        args(Argument.Second),
      ]);
    });
    // Both are for the app's subclass to override.
    for (const selector of ["loadFromContents:ofType:error:", "contentsForType:error:"])
      this.#method(selector, (self) => {
        const name = this.store.core.registry.record(this.store.core.memory.read(self)).name;
        throw new GuestRaise(
          ExceptionName.InternalInconsistency,
          `${name} must override -${selector}`,
        );
      });
  }
  #installWriting(): void {
    const { host } = this.store;
    this.#method("savingFileType", (self) => this.store.send(self, "fileType"));
    this.#method("fileNameExtensionForType:saveOperation:", (self) =>
      this.store.send(this.store.get(self).url, "pathExtension"),
    );
    this.#method("fileAttributesToWriteToURL:forSaveOperation:error:", () =>
      this.store.send(host.classNamed("NSDictionary"), "dictionary"),
    );
    this.#method("saveToURL:forSaveOperation:completionHandler:", (self, args) => {
      const url = args(Argument.First),
        operation = args(Argument.Second);
      return this.store.finish([self, url], args(Argument.Third), async () => {
        const done = await this.store.save(self, url, operation);
        const { state } = this.store.get(self);
        // Creating a document's file also opens the document.
        if (done && operation !== OVERWRITING)
          await this.store.setState(self, state & ~DocumentState.Closed);
        // Changes made during the save wait for the next one.
        if (done) this.store.follow(self);
        return done;
      });
    });
    for (const selector of [
      "autosaveWithCompletionHandler:",
      "savePresentedItemChangesWithCompletionHandler:",
    ])
      this.#method(selector, async (self, args) => {
        const block = args(Argument.First);
        if (await this.store.send(self, "hasUnsavedChanges"))
          await host.send(self, "saveToURL:forSaveOperation:completionHandler:", [
            this.store.get(self).url,
            OVERWRITING,
            block,
          ]);
        else await this.store.finish([self], block, () => Promise.resolve(YES));
      });
    this.#method("closeWithCompletionHandler:", (self, args) =>
      this.store.finish([self], args(Argument.First), async () => {
        const done = (await this.store.send(self, "hasUnsavedChanges"))
          ? await this.store.save(self, this.store.get(self).url, OVERWRITING)
          : YES;
        await this.store.setState(self, this.store.get(self).state | DocumentState.Closed);
        this.store.follow(self);
        return done;
      }),
    );
    this.#method("writeContents:andAttributes:safelyToURL:forSaveOperation:error:", (self, args) =>
      this.store.send(self, "writeContents:toURL:forSaveOperation:originalContentsURL:error:", [
        args(Argument.First),
        args(Argument.Third),
        args(Argument.Fourth),
        this.store.get(self).url,
        args(Argument.Fifth),
      ]),
    );
    this.#method(
      "writeContents:toURL:forSaveOperation:originalContentsURL:error:",
      async (_self, args) => {
        const contents = args(Argument.First),
          url = args(Argument.Second),
          error = args(Argument.Fifth);
        return (await host.send(contents, "isKindOfClass:", [host.classNamed("NSFileWrapper")]))
          ? this.store.send(contents, "writeToURL:options:originalContentsURL:error:", [
              url,
              ATOMIC,
              args(Argument.Fourth),
              error,
            ])
          : this.store.send(contents, "writeToURL:options:error:", [url, ATOMIC, error]);
      },
    );
    this.#method("handleError:userInteractionPermitted:", (self, args) =>
      host.send(self, "finishedHandlingError:recovered:", [args(Argument.First), NO]),
    );
    idleMethods(
      host,
      CLASS,
      "finishedHandlingError:recovered: userInteractionNoLongerPermittedForError:",
    );
  }
  #installChanges(): void {
    const { host } = this.store;
    const setUndo = async (self: number, manager: number) => {
      const document = this.store.get(self),
        old = document.undo;
      await this.store.observe(self, old, false);
      document.undo = manager ? host.retain(manager) : 0;
      await this.store.observe(self, manager, true);
      if (old) await host.release(old);
    };
    this.#method("undoManager", async (self) => {
      if (!this.store.get(self).undo) {
        const manager = await this.store.send(host.classNamed("NSUndoManager"), "new");
        await setUndo(self, manager);
        await host.release(manager);
      }
      return this.store.get(self).undo;
    });
    this.#method("setUndoManager:", (self, args) => setUndo(self, args(Argument.First)));
    for (const [, action, kind] of UNDO_CHANGES)
      this.#method(action, async (self) => {
        // Undoing closes a group of its own, and an inner group is part of its outer one.
        if (kind === ChangeKind.Done && (await this.#nested(self))) return;
        await host.send(self, "updateChangeCount:", [kind]);
      });
    this.#method("updateChangeCount:", (self, args) => {
      this.store.get(self).changes.update(args(Argument.First));
      this.store.follow(self);
    });
    this.#method("hasUnsavedChanges", (self) => Number(this.store.get(self).changes.changed));
    this.#method("changeCountTokenForSaveOperation:", (self) =>
      this.store.send(host.classNamed("NSNumber"), "numberWithInt:", [
        this.store.get(self).changes.token(),
      ]),
    );
    this.#method("updateChangeCountWithToken:forSaveOperation:", async (self, args) => {
      const token = await this.store.send(args(Argument.First), "intValue");
      this.store.get(self).changes.saved(token | 0);
      this.store.follow(self);
    });
  }
  async #nested(self: number): Promise<boolean> {
    const { undo } = this.store.get(self);
    for (const state of ["isUndoing", "isRedoing", "groupingLevel"])
      if (await this.store.send(undo, state)) return true;
    return false;
  }
  /** NSFilePresenter: no other process or iCloud changes the file behind the document's back. */
  #installPresenter(): void {
    const { host } = this.store;
    this.#method("presentedItemURL", (self) => this.store.get(self).url);
    this.#method("presentedItemOperationQueue", () =>
      this.store.send(host.classNamed("NSOperationQueue"), "mainQueue"),
    );
    this.#method("accommodatePresentedItemDeletionWithCompletionHandler:", async (self, args) => {
      const block = args(Argument.First);
      await this.store.setState(self, this.store.get(self).state | DocumentState.Closed);
      if (block) await host.callBlock(block, [0]);
    });
    this.#method(
      "accommodatePresentedSubitemDeletionAtURL:completionHandler:",
      async (_self, args) => {
        if (args(Argument.Second)) await host.callBlock(args(Argument.Second), [0]);
      },
    );
    for (const selector of ["relinquishPresentedItemToReader:", "relinquishPresentedItemToWriter:"])
      this.#method(selector, async (_self, args) => {
        if (args(Argument.First)) await host.callBlock(args(Argument.First), [0]);
      });
    idleMethods(
      host,
      CLASS,
      `presentedItemDidChange presentedItemDidGainVersion: presentedItemDidLoseVersion:
       presentedItemDidMoveToURL: presentedItemDidResolveConflictVersion:
       presentedSubitemAtURL:didGainVersion: presentedSubitemAtURL:didLoseVersion:
       presentedSubitemAtURL:didMoveToURL: presentedSubitemAtURL:didResolveConflictVersion:
       presentedSubitemDidAppearAtURL: presentedSubitemDidChangeAtURL:`,
    );
  }
}
