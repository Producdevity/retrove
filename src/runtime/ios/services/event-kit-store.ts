import { Argument, type HostMethod } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { Class } from "./event-kit-items";
import { replyLater, type ServiceHost } from "./host";

export const DOMAIN = "EKErrorDomain";
/** EKErrorEventStoreNotAuthorized. */
const NOT_AUTHORIZED = 29;
const AUTHORIZATION_DENIED = 2;
const PREDICATE = "EKPredicate";

type Store = (selector: string, implementation: HostMethod) => void;

/** Reports the failure a store without calendar access gives for every change. */
function refuse(host: ServiceHost, output: number): number {
  if (output) host.write(output, host.error(NOT_AUTHORIZED, DOMAIN));
  return 0;
}

function installPredicates(host: ServiceHost, store: Store): void {
  host.hostClass(PREDICATE, "NSPredicate");
  installInstanceValues(host, PREDICATE, { objects: ["startDate", "endDate", "calendars"] });
  host.method(PREDICATE, false, "evaluateWithObject:", () => 0);
  host.method(PREDICATE, false, "copy", (self) => host.retain(self));
  store("predicateForEventsWithStartDate:endDate:calendars:", async (_, args) => {
    const predicate = host.autorelease(host.alloc(host.classNamed(PREDICATE)));
    await host.send(predicate, "setStartDate:", [args(Argument.First)]);
    await host.send(predicate, "setEndDate:", [args(Argument.Second)]);
    await host.send(predicate, "setCalendars:", [args(Argument.Third)]);
    return predicate;
  });
  for (const selector of [
    "predicateForRemindersInCalendars:",
    "predicateForIncompleteRemindersWithDueDateStarting:ending:calendars:",
    "predicateForCompletedRemindersWithCompletionDateStarting:ending:calendars:",
  ])
    store(selector, () => host.autorelease(host.alloc(host.classNamed(PREDICATE))));
}

function installQueries(host: ServiceHost, store: Store): void {
  for (const selector of [
    "calendars",
    "calendarsForEntityType:",
    "sources",
    "eventsMatchingPredicate:",
  ])
    store(selector, () => host.array([]));
  for (const selector of [
    "calendarItemWithIdentifier:",
    "calendarWithIdentifier:",
    "eventWithIdentifier:",
    "sourceWithIdentifier:",
    "defaultCalendarForNewEvents",
    "defaultCalendarForNewReminders",
    "eventStoreIdentifier",
  ])
    store(selector, () => 0);
  store("calendarItemsWithExternalIdentifier:", () => host.array([]));
  store("enumerateEventsMatchingPredicate:usingBlock:", () => undefined);
  store("fetchRemindersMatchingPredicate:completion:", async (_, args) => {
    await replyLater(host, args(Argument.Second), () => [host.array([])]);
    return host.autorelease(host.alloc(host.classNamed("NSObject")));
  });
  for (const selector of ["cancelFetchRequest:", "refreshSourcesIfNecessary", "reset"])
    store(selector, () => undefined);
}

/** Every save and remove, by the position of its NSError output argument. */
const CHANGES: readonly (readonly [selector: string, output: number])[] = [
  ["saveEvent:span:error:", Argument.Third],
  ["saveEvent:span:commit:error:", Argument.Fourth],
  ["removeEvent:span:error:", Argument.Third],
  ["removeEvent:span:commit:error:", Argument.Fourth],
  ["saveReminder:commit:error:", Argument.Third],
  ["removeReminder:commit:error:", Argument.Third],
  ["saveCalendar:commit:error:", Argument.Third],
  ["removeCalendar:commit:error:", Argument.Third],
  ["commit:", Argument.First],
];

export function installEventStore(host: ServiceHost): void {
  host.hostClass(Class.Store, "NSObject");
  const store: Store = (selector, implementation) =>
    host.method(Class.Store, false, selector, implementation);
  host.method(Class.Store, false, "init", (self) => self);
  host.method(Class.Store, true, "authorizationStatusForEntityType:", () => AUTHORIZATION_DENIED);
  store("requestAccessToEntityType:completion:", (_, args) =>
    replyLater(host, args(Argument.Second), () => [0, 0]),
  );
  for (const [selector, output] of CHANGES)
    store(selector, (_, args) => refuse(host, args(output)));
  installQueries(host, store);
  installPredicates(host, store);
}
