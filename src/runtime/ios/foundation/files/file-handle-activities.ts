import type { Eventually } from "../../libc/files/eventually";
import { ExceptionName, GuestRaise } from "../exceptions";
import type { LoopSource } from "../loop-sources";
import { RunLoopMode } from "../ports";
import type { FileHandles } from "./file-handles";
import type { HostFiles } from "./host-files";

/** What an idle turn finds, without an array of its own. */
const NONE: readonly never[] = [];

const CLASS = "NSFileHandle";
const DATA_ITEM = "NSFileHandleNotificationDataItem";
const HANDLE_ITEM = "NSFileHandleNotificationFileHandleItem";
type Kind = "read" | "readToEnd" | "wait" | "accept";
const ACTIVITIES: readonly [string, Kind][] = [
  ["readInBackgroundAndNotify", "read"],
  ["readToEndOfFileInBackgroundAndNotify", "readToEnd"],
  ["waitForDataInBackgroundAndNotify", "wait"],
  ["acceptConnectionInBackgroundAndNotify", "accept"],
];
const NOTIFICATIONS: Readonly<Record<Kind, string>> = {
  read: "NSFileHandleReadCompletionNotification",
  readToEnd: "NSFileHandleReadToEndOfFileCompletionNotification",
  wait: "NSFileHandleDataAvailableNotification",
  accept: "NSFileHandleConnectionAcceptedNotification",
};

interface Activity {
  readonly kind: Kind;
  readonly loop: number;
  readonly modes: ReadonlySet<string>;
  readonly chunks: Uint8Array[];
}

/** The background read, wait or accept a handle does for one run loop, ending in a notification. */
export class HandleActivities implements LoopSource {
  private readonly running = new Map<number, Activity>();
  constructor(
    private readonly files: HostFiles,
    private readonly handles: FileHandles,
  ) {}

  start(self: number, kind: Kind, modes: number): void {
    const { host } = this.files;
    this.handles.descriptor(self);
    const current = this.running.get(self);
    if (current?.kind === kind) return;
    if (current)
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "Activity already in progress on file handle",
      );
    const names = modes ? host.items(modes).map(host.text) : [RunLoopMode.Default];
    host.retain(self);
    this.running.set(self, { kind, loop: host.currentLoop(), modes: new Set(names), chunks: [] });
  }
  async cancel(self: number): Promise<void> {
    if (this.running.delete(self)) await this.files.host.release(self);
  }
  private active(loop: number, mode: string): readonly [number, Activity][] {
    if (!this.running.size) return NONE;
    return [...this.running].filter(
      ([, activity]) =>
        activity.loop === loop && this.files.host.inMode(loop, activity.modes, mode),
    );
  }
  waiting(loop: number, mode: string): boolean {
    return this.active(loop, mode).length > 0;
  }
  ready(loop: number, mode: string): boolean {
    return this.active(loop, mode).some(([self]) => this.handles.readable(self));
  }
  pending(): number {
    return [...this.running.keys()].filter((self) => this.handles.readable(self)).length;
  }
  pump(loop: number, mode: string): Eventually<boolean> {
    return this.ready(loop, mode) && this.advanceAll(loop, mode);
  }
  private async advanceAll(loop: number, mode: string): Promise<boolean> {
    let handled = false;
    for (const [self, activity] of this.active(loop, mode)) {
      if (this.running.get(self) !== activity || !this.handles.readable(self)) continue;
      if (await this.advance(self, activity)) handled = true;
    }
    return handled;
  }
  /** Does the activity's work; false while a read to the end of file still lacks some. */
  private async advance(self: number, activity: Activity): Promise<boolean> {
    const { host } = this.files;
    let info = 0;
    if (activity.kind === "readToEnd") {
      const bytes = await this.handles.available(self);
      if (bytes.length) activity.chunks.push(bytes);
      if (bytes.length && this.handles.device(self)) return false;
      info = await this.info(DATA_ITEM, this.handles.data(activity.chunks));
    } else if (activity.kind === "read")
      info = await this.info(DATA_ITEM, this.handles.data([await this.handles.available(self)]));
    else if (activity.kind === "accept")
      info = await this.info(HANDLE_ITEM, await this.handles.accept(self));
    this.running.delete(self);
    try {
      const center = await this.files.sendNumber(
        this.files.className("NSNotificationCenter"),
        "defaultCenter",
      );
      await host.send(center, "postNotificationName:object:userInfo:", [
        host.string(NOTIFICATIONS[activity.kind]),
        self,
        info,
      ]);
    } finally {
      await host.release(self);
    }
    return true;
  }
  private info(key: string, value: number): Promise<number> {
    const { files } = this;
    return files.sendNumber(files.className("NSDictionary"), "dictionaryWithObject:forKey:", [
      value,
      files.host.string(key),
    ]);
  }
}

export function installHandleActivities(files: HostFiles, handles: FileHandles): HandleActivities {
  const { host } = files;
  const activities = new HandleActivities(files, handles);
  host.addLoopSource(activities);
  for (const [selector, kind] of ACTIVITIES) {
    host.method(CLASS, false, selector, (self) => activities.start(self, kind, 0));
    host.method(CLASS, false, `${selector}ForModes:`, (self, args) =>
      activities.start(self, kind, args(0)),
    );
  }
  return activities;
}
