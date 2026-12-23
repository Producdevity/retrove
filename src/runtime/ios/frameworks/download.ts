import { DownloadError } from "../../../pwa/kept-files";

/** Loads code that is outside the main bundle, with one more try after a failure. */
export async function download<Code>(name: string, load: () => Promise<Code>): Promise<Code> {
  try {
    return await load();
  } catch {
    try {
      return await load();
    } catch (cause) {
      throw new DownloadError(
        `Could not download ${name}, which this app needs. Check your connection, then try again.`,
        { cause },
      );
    }
  }
}

/** Runs what needs a download, or `without` when that failed. */
export async function unlessOffline<Result>(
  run: () => Result | Promise<Result>,
  without: (error: DownloadError) => Result | Promise<Result>,
): Promise<Result> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof DownloadError)) throw error;
    return without(error);
  }
}
