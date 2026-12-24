/** Another tab may still answer reads from memory, so nothing may be written yet. */
export class SavesInUse extends Error {
  override readonly name = "SavesInUse";
  constructor(options?: ErrorOptions) {
    super(
      "This app's saves are in use in another Retrove window. Close that window and try again.",
      options,
    );
  }
}
