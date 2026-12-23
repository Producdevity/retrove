import { MediaLate } from "./media-event";

const known = new WeakMap<object, Map<string, MediaLate>>();

/** Whether media answers in time, by its file: an app waits for a silent one only once. */
export class LateFiles {
  readonly #files: Map<string, MediaLate>;
  /** The files of an app, which `host` stands for. */
  constructor(host: object) {
    this.#files = known.get(host) ?? new Map<string, MediaLate>();
    known.set(host, this.#files);
  }
  /** Does something with the media of a file, or fails at once if the file was late before. */
  async timely<Result>(file: string, work: () => Promise<Result>): Promise<Result> {
    const late = this.#files.get(file);
    if (late) throw late;
    try {
      return await work();
    } catch (error) {
      if (error instanceof MediaLate) this.#files.set(file, error);
      throw error;
    }
  }
}
