import { installCalendarItems } from "./event-kit-items";
import { DOMAIN, installEventStore } from "./event-kit-store";
import type { ServiceHost } from "./host";

export const EventSymbols: Readonly<Record<string, string>> = { _EKErrorDomain: DOMAIN };

/** EventKit with calendar access denied: items keep their values but are never saved. */
export function installCalendarEvents(host: ServiceHost): void {
  installCalendarItems(host);
  installEventStore(host);
}
