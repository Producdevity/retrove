/** UIDocumentState bits. */
export const DocumentState = {
  Normal: 0,
  Closed: 1,
  SavingError: 4,
  EditingDisabled: 8,
} as const;
/** UIDocumentChangeKind. */
export const ChangeKind = { Done: 0, Undone: 1, Redone: 2, Cleared: 3 } as const;

/** Whether a document has changes to save, from the changes its undo manager reports. */
export class ChangeCount {
  #count = 0;
  /** A redo after an undo of saved work, or an undo behind it, leaves the saved state for good. */
  #diverged = false;
  /** The count at the last token, and whether new work has left that state for good since. */
  #marked = 0;
  #divergedSince = false;
  get changed(): boolean {
    return this.#diverged || this.#count !== 0;
  }
  update(kind: number): void {
    if (kind === ChangeKind.Cleared) return this.clear();
    if (kind === ChangeKind.Undone) this.#count--;
    else {
      // New work after undoing past the save: no undo leads back to what was saved.
      if (kind === ChangeKind.Done) {
        this.#diverged ||= this.#count < 0;
        this.#divergedSince ||= this.#count < this.#marked;
      }
      this.#count++;
    }
  }
  clear(): void {
    this.#count = this.#marked = 0;
    this.#diverged = this.#divergedSince = false;
  }
  /** A mark of the changes made so far, which a finished save hands back. */
  token(): number {
    this.#marked = this.#count;
    this.#divergedSince = false;
    return this.#count;
  }
  /** Drops the changes a save has written; ones made during it stay. */
  saved(token: number): void {
    this.#count -= token;
    this.#marked -= token;
    this.#diverged = this.#divergedSince;
  }
}
