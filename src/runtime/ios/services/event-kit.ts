import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { replyLater, type ServiceHost } from "./host";

const Class = { Item: "EKCalendarItem", Event: "EKEvent", Store: "EKEventStore" } as const;
const DOMAIN = "EKErrorDomain";
/** EKErrorEventStoreNotAuthorized and EKAuthorizationStatusDenied. */
const NOT_AUTHORIZED = 29;
const AUTHORIZATION_DENIED = 2;
export const EventSymbols: Readonly<Record<string, string>> = { _EKErrorDomain: DOMAIN };

/** EventKit with calendar access denied: events keep their values but are never saved. */
export function installCalendarEvents(host: ServiceHost): void {
  host.hostClass(Class.Item, "NSObject");
  host.hostClass(Class.Event, Class.Item);
  host.hostClass(Class.Store, "NSObject");
  installInstanceValues(host, Class.Item, {
    objects: ["title", "location", "notes", "calendar", "timeZone"],
  });
  installInstanceValues(
    host,
    Class.Event,
    { objects: ["startDate", "endDate"], flags: { allDay: 0 } },
    (self) => host.deallocAs(Class.Item, self),
  );
  host.method(Class.Event, true, "eventWithEventStore:", (self) =>
    host.autorelease(host.alloc(self)),
  );
  host.method(Class.Store, false, "init", (self) => self);
  host.method(Class.Store, true, "authorizationStatusForEntityType:", () => AUTHORIZATION_DENIED);
  host.method(Class.Store, false, "defaultCalendarForNewEvents", () => 0);
  host.method(Class.Store, false, "saveEvent:span:error:", (_self, args) => {
    if (args(Argument.Third)) host.write(args(Argument.Third), host.error(NOT_AUTHORIZED, DOMAIN));
    return 0;
  });
  host.method(Class.Store, false, "requestAccessToEntityType:completion:", (_self, args) =>
    replyLater(host, args(Argument.Second), () => [0, 0]),
  );
}
