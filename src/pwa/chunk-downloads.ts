const downloads = new Map<string, Promise<void>>();

function started(): ReadonlySet<string> {
  if (typeof document === "undefined") return new Set();
  const scripts = [...document.querySelectorAll("script[src]")].map((script) =>
    script instanceof HTMLScriptElement ? script.src : "",
  );
  const links = [...document.querySelectorAll('link[rel="modulepreload"]')].map((link) =>
    link instanceof HTMLLinkElement ? link.href : "",
  );
  return new Set([...scripts, ...links]);
}

async function download(address: string): Promise<void> {
  const response = await fetch(address);
  if (!response.ok) throw new Error(`${address} answered ${response.status}`);
  await response.arrayBuffer();
}

/**
 * Brings the scripts of a chunk into the browser's cache before they are imported. Safari remembers
 * a script that could not be imported until the page is reloaded, but tries a download again.
 */
export async function downloadChunks(addresses: readonly string[]): Promise<void> {
  const known = started();
  await Promise.all(
    addresses
      .filter((address) => address.endsWith(".js") && !known.has(address))
      .map((address) => {
        const running =
          downloads.get(address) ??
          download(address).catch((error: unknown) => {
            downloads.delete(address);
            throw error;
          });
        downloads.set(address, running);
        return running;
      }),
  );
}
