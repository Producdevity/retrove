import { emptyGetters } from "../frameworks/helpers";
import { doubleFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { holdCopy, type ServiceHost } from "../services/host";

const ALARM = "EKAlarm";
const LOCATION = "EKStructuredLocation";
const SOURCE = "EKSource";
const PARTICIPANT = "EKParticipant";

/** An alarm fires at a date or at an offset from its event; setting one takes the place of the other. */
function installAlarm(host: ServiceHost): void {
  host.hostClass(ALARM, "NSObject");
  const values = installInstanceValues(host, ALARM, {
    objects: ["absoluteDate", "structuredLocation"],
    words: { proximity: 0 },
    doubles: { relativeOffset: 0 },
  });
  const setDate = async (self: number, date: number) => {
    await holdCopy(host, values, self, "absoluteDate", date);
    if (date) values.set(self, "relativeOffset", 0);
  };
  const setOffset = async (self: number, seconds: number) => {
    values.set(self, "relativeOffset", seconds);
    await values.hold(self, "absoluteDate", 0);
  };
  host.method(ALARM, false, "setAbsoluteDate:", (self, args) =>
    setDate(self, args(Argument.First)),
  );
  host.method(ALARM, false, "setRelativeOffset:", (self, args) =>
    setOffset(self, doubleFromBits(args(Argument.First), args(Argument.Second))),
  );
  host.method(ALARM, true, "alarmWithAbsoluteDate:", async (self, args) => {
    const alarm = host.autorelease(host.alloc(self));
    await setDate(alarm, args(Argument.First));
    return alarm;
  });
  host.method(ALARM, true, "alarmWithRelativeOffset:", async (self, args) => {
    const alarm = host.autorelease(host.alloc(self));
    await setOffset(alarm, doubleFromBits(args(Argument.First), args(Argument.Second)));
    return alarm;
  });
  host.method(ALARM, false, "copyWithZone:", async (self) => {
    const copy = host.alloc(host.classNamed(ALARM));
    for (const name of ["absoluteDate", "structuredLocation"])
      await values.hold(copy, name, values.get(self, name));
    for (const name of ["proximity", "relativeOffset"])
      values.set(copy, name, values.get(self, name));
    return copy;
  });
}

function installLocation(host: ServiceHost): void {
  host.hostClass(LOCATION, "NSObject");
  const values = installInstanceValues(host, LOCATION, {
    objects: ["title", "geoLocation"],
    doubles: { radius: 0 },
  });
  host.method(LOCATION, true, "locationWithTitle:", async (self, args) => {
    const location = host.autorelease(host.alloc(self));
    await holdCopy(host, values, location, "title", args(Argument.First));
    return location;
  });
}

/** The values calendar items hold, and the accounts and guests that only a calendar supplies. */
export function installCalendarValues(host: ServiceHost): void {
  installAlarm(host);
  installLocation(host);
  host.hostClass(SOURCE, "NSObject");
  emptyGetters(host, SOURCE, "sourceIdentifier sourceType title");
  for (const selector of ["calendars", "calendarsForEntityType:"])
    host.method(SOURCE, false, selector, () => host.send(host.classNamed("NSSet"), "set"));
  host.hostClass(PARTICIPANT, "NSObject");
  emptyGetters(
    host,
    PARTICIPANT,
    "URL name isCurrentUser participantRole participantStatus participantType ABRecordWithAddressBook:",
  );
}
