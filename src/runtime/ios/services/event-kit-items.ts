import { pointer } from "../foundation/operations/host";
import { Argument, type HostMethod } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import type { ServiceHost } from "./host";

export const Class = {
  Item: "EKCalendarItem",
  Event: "EKEvent",
  Reminder: "EKReminder",
  Calendar: "EKCalendar",
  Store: "EKEventStore",
} as const;
const NO_BIRTHDAY_PERSON = -1;
const LIST_NAMES = [
  ["alarms", "Alarm"],
  ["recurrenceRules", "RecurrenceRule"],
] as const;
const upper = (name: string) => `${name.slice(0, 1).toUpperCase()}${name.slice(1)}`;

async function elements(host: ServiceHost, array: number): Promise<number[]> {
  if (!array) return [];
  const count = pointer(await host.send(array, "count"));
  const result: number[] = [];
  for (let index = 0; index < count; index += 1)
    result.push(pointer(await host.send(array, "objectAtIndex:", [index])));
  return result;
}

/** The retained element lists of calendar items. */
class ItemLists {
  readonly #lists = new Map<number, Map<string, number[]>>();
  readonly #identifiers = new Map<number, string>();
  constructor(readonly host: ServiceHost) {}
  get(self: number, name: string): number[] {
    return this.#lists.get(self)?.get(name) ?? [];
  }
  identifier(self: number): string {
    let id = this.#identifiers.get(self);
    if (!id) this.#identifiers.set(self, (id = crypto.randomUUID().toUpperCase()));
    return id;
  }
  async set(self: number, name: string, values: readonly number[]): Promise<void> {
    const old = this.get(self, name);
    let lists = this.#lists.get(self);
    if (!lists) this.#lists.set(self, (lists = new Map<string, number[]>()));
    lists.set(
      name,
      values.map((value) => this.host.retain(value)),
    );
    for (const value of old) await this.host.release(value);
  }
  async clear(self: number): Promise<void> {
    for (const [name] of LIST_NAMES) await this.set(self, name, []);
    this.#lists.delete(self);
    this.#identifiers.delete(self);
  }
}

function installLists(host: ServiceHost, lists: ItemLists): void {
  const item = (selector: string, implementation: HostMethod) =>
    host.method(Class.Item, false, selector, implementation);
  for (const [name, singular] of LIST_NAMES) {
    item(name, (self) => {
      const values = lists.get(self, name);
      return values.length ? host.array(values) : 0;
    });
    item(`set${upper(name)}:`, async (self, args) =>
      lists.set(self, name, await elements(host, args(Argument.First))),
    );
    item(`add${singular}:`, (self, args) =>
      lists.set(self, name, [...lists.get(self, name), args(Argument.First)]),
    );
    item(`remove${singular}:`, (self, args) =>
      lists.set(
        self,
        name,
        lists.get(self, name).filter((value) => value !== args(Argument.First)),
      ),
    );
    item(`has${singular}s`, (self) => (lists.get(self, name).length ? 1 : 0));
  }
}

function installItem(host: ServiceHost): void {
  const lists = new ItemLists(host);
  host.hostClass(Class.Item, "NSObject");
  const values = installInstanceValues(
    host,
    Class.Item,
    { objects: ["title", "location", "notes", "calendar", "timeZone", "URL"] },
    async (self) => {
      await lists.clear(self);
      host.destroy(self);
    },
  );
  installLists(host, lists);
  const item = (selector: string, implementation: HostMethod) =>
    host.method(Class.Item, false, selector, implementation);
  item("calendarItemIdentifier", (self) => host.autorelease(host.string(lists.identifier(self))));
  item("hasNotes", async (self) => {
    const notes = values.get(self, "notes");
    return notes && pointer(await host.send(notes, "length")) ? 1 : 0;
  });
  item("hasAttendees", () => 0);
  for (const unsaved of [
    "UUID",
    "attendees",
    "calendarItemExternalIdentifier",
    "creationDate",
    "lastModifiedDate",
  ])
    item(unsaved, () => 0);
}

function installEvent(host: ServiceHost): void {
  host.hostClass(Class.Event, Class.Item);
  installInstanceValues(
    host,
    Class.Event,
    { objects: ["startDate", "endDate"], words: { availability: 0 }, flags: { allDay: 0 } },
    (self) => host.deallocAs(Class.Item, self),
  );
  const event = (selector: string, implementation: HostMethod) =>
    host.method(Class.Event, false, selector, implementation);
  host.method(Class.Event, true, "eventWithEventStore:", (self) =>
    host.autorelease(host.alloc(self)),
  );
  event("birthdayPersonID", () => NO_BIRTHDAY_PERSON);
  for (const unsaved of ["eventIdentifier", "organizer", "isDetached", "status", "refresh"])
    event(unsaved, () => 0);
  event("compareStartDateWithEvent:", async (self, args) => {
    const mine = pointer(await host.send(self, "startDate")),
      theirs = pointer(await host.send(args(Argument.First), "startDate"));
    return mine && theirs ? pointer(await host.send(mine, "compare:", [theirs])) : 0;
  });
}

function installReminder(host: ServiceHost): void {
  host.hostClass(Class.Reminder, Class.Item);
  installInstanceValues(
    host,
    Class.Reminder,
    {
      objects: ["completionDate", "dueDateComponents", "startDateComponents"],
      words: { priority: 0 },
      flags: { completed: 0 },
    },
    (self) => host.deallocAs(Class.Item, self),
  );
  host.method(Class.Reminder, true, "reminderWithEventStore:", (self) =>
    host.autorelease(host.alloc(self)),
  );
}

function installCalendar(host: ServiceHost): void {
  host.hostClass(Class.Calendar, "NSObject");
  installInstanceValues(host, Class.Calendar, {
    objects: ["title", "source"],
    words: { CGColor: 0, allowedEntityTypes: 1 },
  });
  host.method(Class.Calendar, true, "calendarWithEventStore:", (self) =>
    host.autorelease(host.alloc(self)),
  );
  host.method(Class.Calendar, true, "calendarForEntityType:eventStore:", async (self, args) => {
    const calendar = host.autorelease(host.alloc(self));
    await host.send(calendar, "setAllowedEntityTypes:", [1 << args(Argument.First)]);
    return calendar;
  });
  const calendar = (selector: string, value: number) =>
    host.method(Class.Calendar, false, selector, () => value);
  calendar("allowsContentModifications", 1);
  for (const unsaved of ["calendarIdentifier", "isImmutable", "isSubscribed", "type"])
    calendar(unsaved, 0);
  calendar("supportedEventAvailabilities", 0);
}

export function installCalendarItems(host: ServiceHost): void {
  installItem(host);
  installEvent(host);
  installReminder(host);
  installCalendar(host);
}
