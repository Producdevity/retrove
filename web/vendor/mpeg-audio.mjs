/** Loads the decoder module that scripts/build-mpeg-audio.py makes. */
const { sin, cos, log, pow } = Math;
/** A game waits for the decoder, so a download that stalls has to fail at some point. */
const DOWNLOAD_MILLISECONDS = 10_000;
let compiled;

async function download(address) {
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), DOWNLOAD_MILLISECONDS);
  try {
    const response = await fetch(address, { signal: controller.signal });
    if (!response.ok) throw new Error(`Could not load the audio decoder (${response.status})`);
    return await response.arrayBuffer();
  } finally {
    clearTimeout(timer);
  }
}

async function compile() {
  const address = new URL("mpeg-audio.wasm", import.meta.url);
  let bytes;
  if (address.protocol === "file:") {
    const { readFile } = await import("node:fs/promises");
    bytes = await readFile(address);
  } else bytes = await download(address);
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
