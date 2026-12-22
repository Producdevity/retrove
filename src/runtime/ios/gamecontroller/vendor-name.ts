/** What browsers add to a controller's name: Chrome in brackets, Firefox before it, WebKit after it. */
const ADDITIONS = [
  /\s*\((?:[^()]*\bSTANDARD GAMEPAD\b[^()]*|\s*Vendor: [^()]*)\)\s*$/i,
  /^[\da-f]{1,4}-[\da-f]{1,4}-/i,
  /\s+Extended Gamepad\s*$/,
] as const;
/** Firefox's id on Windows, which names the interface and not the controller. */
const INTERFACE = /^xinput$/i;

/** The name of a controller in the browser's `id`, or nothing if the id has none. */
export function vendorName(id: string): string | undefined {
  const name = ADDITIONS.reduce((rest, addition) => rest.replace(addition, ""), id).trim();
  return name && !INTERFACE.test(name) ? name : undefined;
}
