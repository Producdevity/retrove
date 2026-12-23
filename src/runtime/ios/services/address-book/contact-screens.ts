import type { FrameworkHost } from "../../frameworks/framework";
import { installInstanceValues, type PropertyNames } from "../../objc/instance-values";
import { SystemPages, type SystemPage } from "../../system-screens/page";
import { endWhenShown, type ServiceHost } from "../host";
import { PersonProperty } from "./constants";
import type { MultiValues } from "./multi-value";
import type { AddressRecords } from "./records";

const PICKER = "ABPeoplePickerNavigationController";
const NEW = "ABNewPersonViewController";
const PERSON = "ABPersonViewController";
const UNKNOWN = "ABUnknownPersonViewController";
const CONTROLLER = "UIViewController";
const NAVIGATION = "UINavigationController";

function declare(host: ServiceHost, name: string, parent: string, names: PropertyNames) {
  host.hostClass(name, parent);
  return installInstanceValues(host, name, names, (self) => host.deallocAs(parent, self));
}
/** Switches named without `is`, which the plain one-word values are. */
const words = (delegate: string, ...switches: string[]): Record<string, number> => ({
  [delegate]: 0,
  addressBook: 0,
  ...Object.fromEntries(switches.map((name) => [name, 0])),
});

/** No contact can be read or added, so choosing and adding one end as if the player cancelled. */
function installClosingScreens(host: ServiceHost): void {
  const picker = declare(host, PICKER, NAVIGATION, {
    objects: ["displayedProperties"],
    words: words("peoplePickerDelegate"),
  });
  endWhenShown(
    host,
    PICKER,
    (self) => picker.get(self, "peoplePickerDelegate"),
    "peoplePickerNavigationControllerDidCancel:",
  );
  const adding = declare(host, NEW, CONTROLLER, {
    objects: ["displayedPerson", "parentGroup"],
    words: words("newPersonViewDelegate"),
  });
  endWhenShown(
    host,
    NEW,
    (self) => adding.get(self, "newPersonViewDelegate"),
    "newPersonViewController:didCompleteWithNewPerson:",
    () => [0],
  );
}

/** Screens for a contact; its person may be one the app made itself. */
export function installContactScreens(
  framework: FrameworkHost,
  records: AddressRecords,
  multi: Pick<MultiValues, "entries">,
): void {
  const { service: host } = framework,
    pages = new SystemPages(framework);
  installClosingScreens(host);
  const details = (person: number): string => {
    const numbers = [PersonProperty.Phone, PersonProperty.Email]
      .flatMap(({ id }) => multi.entries(records.value(person, id)))
      .map(({ value }) => host.text(value));
    return numbers.join("\n");
  };
  const close = async (self: number): Promise<void> => {
    await host.send(self, "dismissModalViewControllerAnimated:", [1]);
  };
  const page = (person: (self: number) => number, extra: (self: number) => string): SystemPage => ({
    title: (self) => records.nameOf(person(self)),
    content: async (self) => {
      const lines = [await records.nameOf(person(self)), extra(self), details(person(self))];
      return pages.text(lines.filter(Boolean).join("\n"));
    },
    done: close,
  });
  const shown = declare(host, PERSON, CONTROLLER, {
    objects: ["displayedProperties", "displayedPerson"],
    words: words("personViewDelegate", "allowsActions", "allowsEditing", "shouldShowLinkedPeople"),
  });
  // A person whose details are plain text has no row to mark.
  host.method(PERSON, false, "setHighlightedItemForProperty:withIdentifier:", () => undefined);
  host.method(
    PERSON,
    true,
    "viewControllerWithRestorationIdentifierPath:coder:",
    (_self, _args) => 0,
  );
  pages.install(
    PERSON,
    page(
      (self) => shown.get(self, "displayedPerson"),
      () => "",
    ),
  );
  installUnknownPerson(host, pages, page);
}

function installUnknownPerson(
  host: ServiceHost,
  pages: SystemPages,
  page: (person: (self: number) => number, extra: (self: number) => string) => SystemPage,
): void {
  const values = declare(host, UNKNOWN, CONTROLLER, {
    objects: ["alternateName", "message", "displayedPerson"],
    words: words("unknownPersonViewDelegate", "allowsActions", "allowsAddingToAddressBook"),
  });
  const base = page(
    (self) => values.get(self, "displayedPerson"),
    (self) => {
      const message = values.get(self, "message");
      return message ? host.text(message) : "";
    },
  );
  pages.install(UNKNOWN, {
    ...base,
    title: async (self) => {
      const alternate = values.get(self, "alternateName");
      return (await base.title(self)) || (alternate ? host.text(alternate) : "");
    },
    done: async (self) => {
      const delegate = values.get(self, "unknownPersonViewDelegate");
      const selector = "unknownPersonViewController:didResolveToPerson:";
      if (delegate) await host.send(delegate, selector, [self, 0], true);
      else await base.done(self);
    },
  });
}
