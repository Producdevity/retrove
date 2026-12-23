import { GuestProcess } from "../../platform";

/** struct kinfo_proc of a 32-bit process. */
const KINFO_BYTES = 492;
const Field = {
  Started: 0,
  Flags: 16,
  Status: 20,
  Process: 24,
  Priority: 160,
  Name: 163,
  RealUser: 280,
  SavedUser: 284,
  RealGroup: 288,
  SavedGroup: 292,
  User: 304,
  GroupCount: 308,
  Group: 312,
  Parent: 416,
  ProcessGroup: 420,
  Terminal: 428,
} as const;
const NAME_BYTES = 16;
/** P_EXEC alone. P_TRACED, which apps look for to find a debugger, stays clear. */
const FLAGS = 0x4000;
const RUNNING = 2;
const DEFAULT_PRIORITY = 31;
const MOBILE = 501;
const LAUNCHD = 1;
const NO_DEVICE = -1;

/** What the kernel tells about the app's own process, the only one it can see. */
export function processInfo(name: string, startedSeconds: number): Uint8Array {
  const bytes = new Uint8Array(KINFO_BYTES),
    view = new DataView(bytes.buffer);
  view.setUint32(Field.Started, startedSeconds, true);
  view.setUint32(Field.Flags, FLAGS, true);
  view.setUint8(Field.Status, RUNNING);
  view.setUint32(Field.Process, GuestProcess.Identifier, true);
  view.setUint8(Field.Priority, DEFAULT_PRIORITY);
  bytes.set(new TextEncoder().encode(name).subarray(0, NAME_BYTES), Field.Name);
  const { RealUser, SavedUser, RealGroup, SavedGroup, User, Group } = Field;
  for (const at of [RealUser, SavedUser, RealGroup, SavedGroup, User, Group])
    view.setUint32(at, MOBILE, true);
  view.setUint16(Field.GroupCount, 1, true);
  view.setUint32(Field.Parent, LAUNCHD, true);
  view.setUint32(Field.ProcessGroup, GuestProcess.Identifier, true);
  view.setInt32(Field.Terminal, NO_DEVICE, true);
  return bytes;
}
