/** Loads the decoder module that scripts/build-mpeg-audio.py makes. */
const { sin, cos, log, pow } = Math;
let compiled;

async function compile() {
  const address = new URL("mpeg-audio.wasm", import.meta.url);
  let bytes;
  if (address.protocol === "file:") {
    const { readFile } = await import("node:fs/promises");
    bytes = await readFile(address);
  } else {
    const response = await fetch(address);
    if (!response.ok) throw new Error(`Could not load the audio decoder (${response.status})`);
    bytes = await response.arrayBuffer();
  }
  return WebAssembly.compile(bytes);
}

/** A new decoder with its own memory. A failed download is tried again by the next call. */
export default async function createMpegAudio() {
  compiled ??= compile().catch((error) => {
    compiled = undefined;
    throw error;
  });
  const instance = await WebAssembly.instantiate(await compiled, { env: { sin, cos, log, pow } });
  return instance.exports;
}
