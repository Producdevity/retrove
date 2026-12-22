import { pointerResult } from "../../objc/runtime-types";
import { HostBlocks } from "../url-session/host-block";
import type { HostFiles } from "./host-files";

const MESSAGE = "NSFilePresenterMessage";
const OPERATION = "NSOperation";
const TRAILING_SLASHES = /\/+$/u;
type Deliver = () => Promise<void>;

/** The process' file presenters and the operations that carry messages to them. */
export class FilePresenters {
  readonly #registered: number[] = [];
  readonly #messages = new Map<number, Deliver>();
  readonly blocks: HostBlocks;
  constructor(readonly files: HostFiles) {
    const { host } = files;
    this.blocks = new HostBlocks(host, "NSFileCoordinator block");
    host.hostClass(MESSAGE, OPERATION);
    host.method(MESSAGE, false, "main", async (self) => {
      const deliver = this.#messages.get(self);
      this.#messages.delete(self);
      await deliver?.();
    });
  }
  get all(): readonly number[] {
    return this.#registered;
  }
  add(presenter: number): void {
    if (presenter && !this.#registered.includes(presenter)) this.#registered.push(presenter);
  }
  remove(presenter: number): void {
    const index = this.#registered.indexOf(presenter);
    if (index >= 0) this.#registered.splice(index, 1);
  }
  /** The path a file URL names, without a trailing slash. */
  async path(url: number): Promise<string | undefined> {
    const { files } = this;
    if (!url || !(await files.sendNumber(url, "isFileURL"))) return undefined;
    const path = files.host.text(await files.sendNumber(url, "path"));
    return path.replace(TRAILING_SLASHES, "") || "/";
  }
  /** Every other presenter with the path it presents now. */
  async others(own: number): Promise<{ presenter: number; path: string }[]> {
    const result: { presenter: number; path: string }[] = [];
    for (const presenter of [...this.#registered]) {
      if (presenter === own) continue;
      const path = await this.path(await this.files.sendNumber(presenter, "presentedItemURL"));
      if (path !== undefined) result.push({ presenter, path });
    }
    return result;
  }
  responds(presenter: number, selector: string): boolean {
    return this.files.host.responds(presenter, selector);
  }
  /**
   * Runs `deliver` in the presenter's operation queue. A presenter on the main queue is messaged
   * in place from the main thread, which could not run the operation while it waits for it.
   */
  async post(presenter: number, deliver: Deliver): Promise<void> {
    const { files } = this,
      { host } = files;
    const queue = await files.sendNumber(presenter, "presentedItemOperationQueue");
    if (!queue) throw new Error("A file presenter needs a presentedItemOperationQueue");
    const main = await files.sendNumber(files.className("NSOperationQueue"), "mainQueue");
    if (queue === main && host.onMainThread()) return deliver();
    host.retain(presenter);
    const operation = pointerResult(await host.send(host.alloc(files.className(MESSAGE)), "init"));
    this.#messages.set(operation, async () => {
      try {
        await deliver();
      } finally {
        await host.release(presenter);
      }
    });
    await host.send(queue, "addOperation:", [operation]);
    await host.release(operation);
  }
  /** Sends a notification the presenter may leave out. */
  async notify(presenter: number, selector: string, urls: readonly number[] = []): Promise<void> {
    const { host } = this.files;
    if (!this.responds(presenter, selector)) return;
    for (const url of urls) host.retain(url);
    await this.post(presenter, async () => {
      await host.send(presenter, selector, [...urls]);
      for (const url of urls) await host.release(url);
    });
  }
}
