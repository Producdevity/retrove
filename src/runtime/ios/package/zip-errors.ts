const DIRECTORY_ERROR = /ZIP directory/;

/** No end record: the file is not a ZIP, or a damaged one that may be rebuilt from its entries. */
export class MissingEndRecord extends Error {
  override readonly name = "MissingEndRecord";
  constructor() {
    super("The file is damaged or is not an IPA or ZIP file.");
  }
}
/** Whether the entries may still be found without the directory. */
export const recoverable = (error: unknown): error is Error =>
  error instanceof MissingEndRecord ||
  (error instanceof Error && DIRECTORY_ERROR.test(error.message));
