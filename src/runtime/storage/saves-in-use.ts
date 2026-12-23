/** Another tab may still answer reads from memory, so nothing may be written yet. */
export class SavesInUse extends Error {
  override readonly name = "SavesInUse";
  constructor(options?: ErrorOptions) {
    super(
      "This app’s saves are still in use in another window. Close that window, then try again.",
      options,
    );
  }
}
