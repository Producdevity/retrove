import { SESSION_LOCK_PREFIX } from "../../runtime/session-lock";
import { parseSession } from "../log-view";
import {
  archiveLastReport,
  LAST_REPORT_KEY,
  readSessions,
  type ReportStorage,
} from "../session-store";
import { crashIssue, type CrashIssue } from "./issue";
import { PageEvent, readSessionText, textField, type SessionText } from "./session-text";

const RECENT_MS = 86_400_000;

/** Reports from before the player noted why a page went away cannot tell a crash from a closed tab. */
function diedOnScreen(session: SessionText): boolean {
  if (session.state !== "unclean" || !textField(session.metadata, "system")) return false;
  const last = session.events.findLast(
    ({ message }) => message === PageEvent.Hidden || message === PageEvent.Shown,
  );
  return last?.message !== PageEvent.Hidden;
}
async function playing(locks: Pick<LockManager, "query">): Promise<boolean> {
  const { held = [] } = await locks.query();
  return held.some((lock) => lock.name?.startsWith(SESSION_LOCK_PREFIX));
}

/** The newest game whose page the browser closed while it was on screen, if that was recent. */
export async function closedSession(
  storage: ReportStorage,
  locks: Pick<LockManager, "query">,
  now = Date.now(),
): Promise<CrashIssue | undefined> {
  if (parseSession(storage.getItem(LAST_REPORT_KEY))?.state === "running") {
    if (await playing(locks)) return undefined;
    archiveLastReport(storage);
  }
  for (const { text } of readSessions(storage)) {
    const session = readSessionText(text);
    if (!session || !diedOnScreen(session)) continue;
    const started = parseSession(text)?.started?.getTime() ?? 0;
    return now - started < RECENT_MS ? crashIssue(text) : undefined;
  }
  return undefined;
}
