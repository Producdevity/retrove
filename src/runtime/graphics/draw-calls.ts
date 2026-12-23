const TEXTURE_DRAWS = ["s", "i", "f", "x"].flatMap((type) => [
  `_glDrawTex${type}OES`,
  `_glDrawTex${type}vOES`,
]);
/** The imports that count as a draw call. */
export const DRAW_CALLS: ReadonlySet<string> = new Set([
  "_glDrawArrays",
  "_glDrawElements",
  "_glDrawRangeElements",
  "_glDrawArraysInstancedEXT",
  "_glDrawElementsInstancedEXT",
  ...TEXTURE_DRAWS,
]);
