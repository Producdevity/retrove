import type { InstalledApplication } from "../../domain/application";
import { DownloadError } from "../../pwa/kept-files";

/** The build whose libraries every installed app is known to have on this device. */
const CHECKED_KEY = "retrove.libraries-kept";

type Marker = Pick<Storage, "getItem" | "setItem" | "removeItem">;
interface LibraryHost {
  readonly build: string;
  readonly marker: () => Marker;
  /** Downloads the guest libraries an app needs and this device does not have. */
  readonly keep: (app: InstalledApplication) => Promise<void>;
  /** An app went without: a download failed, which a later visit repeats, or it is unreadable. */
  readonly failed: (app: InstalledApplication, cause: unknown) => void;
}

/** Keeps the guest libraries of installed apps on this device, so that they start offline. */
export class AppLibraries {
  private missing = false;
  /** Whether every app that is installed has its files, once what is running has ended. */
  private complete = false;
  private running = 0;
  constructor(private readonly host: LibraryHost) {}
  /** Fetches what a new app needs. */
  async added(app: InstalledApplication): Promise<void> {
    await this.marked(() => this.keep(app));
  }
  /**
   * Fetches what the apps installed before this build need, as a build can move functions to a
   * library that they did without so far. Every visit tries again until all of them have it, also
   * after one that was closed too early.
   */
  async updated(list: () => Promise<readonly InstalledApplication[]>): Promise<void> {
    if (this.checked()) return;
    await this.marked(async () => {
      // One after the other: each reads through an app's executable.
      for (const app of await list()) if (!(await this.keep(app))) return;
      this.complete = true;
    });
  }
  /** The mark is away while something runs, so that the next visit looks again if this one ends first. */
  private async marked(run: () => Promise<unknown>): Promise<void> {
    if (!this.running++) {
      this.complete = this.checked();
      if (this.complete) this.mark((marker) => marker.removeItem(CHECKED_KEY));
    }
    try {
      await run();
    } finally {
      if (!--this.running && this.complete && !this.missing)
        this.mark((marker) => marker.setItem(CHECKED_KEY, this.host.build));
    }
  }
  /** False when downloads fail, which they would for the next app as well. */
  private async keep(app: InstalledApplication): Promise<boolean> {
    try {
      await this.host.keep(app);
      return true;
    } catch (cause) {
      this.host.failed(app, cause);
      // An app that cannot be read has no library to wait for, on this visit or a later one.
      if (!(cause instanceof DownloadError)) return true;
      this.missing = true;
      return false;
    }
  }
  private checked(): boolean {
    try {
      return this.host.marker().getItem(CHECKED_KEY) === this.host.build;
    } catch {
      return false;
    }
  }
  private mark(change: (marker: Marker) => void): void {
    try {
      change(this.host.marker());
    } catch {
      // Without storage the next visit only looks again.
    }
  }
}
