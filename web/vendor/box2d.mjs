/** Loads the Box2D module that scripts/build-box2d.py makes. */
export default async function loadBox2d() {
  const address = new URL("box2d.wasm", import.meta.url);
  let bytes;
  if (address.protocol === "file:") {
    const { readFile } = await import("node:fs/promises");
    bytes = await readFile(address);
  } else {
    const response = await fetch(address);
    if (!response.ok) throw new Error(`Could not load the physics engine (${response.status})`);
    bytes = await response.arrayBuffer();
  }
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return instance.exports;
}
