import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { endWhenShown, type ServiceHost } from "../services/host";
import type { SystemPages } from "./page";

const CHOOSER = "EKCalendarChooser";
const EDITOR = "EKEventEditViewController";
const VIEWER = "EKEventViewController";
const CONTROLLER = "UIViewController";
const NAVIGATION = "UINavigationController";
/** EKEventEditViewActionCanceled and EKEventViewActionDone. */
const CANCELLED = 0;
const DONE = 0;
const DETAILS = ["title", "location", "startDate", "endDate", "notes"] as const;

/** Without access to calendars there is none to choose. */
function installChooser(host: ServiceHost): void {
  host.hostClass(CHOOSER, CONTROLLER);
  const values = installInstanceValues(
    host,
    CHOOSER,
    {
      objects: ["selectedCalendars"],
      words: { delegate: 0, showsDoneButton: 0, showsCancelButton: 0 },
    },
    (self) => host.deallocAs(CONTROLLER, self),
  );
  host.method(CHOOSER, false, "selectionStyle", (self) => values.get(self, "selectionStyle"));
  for (const selector of [
    "initWithSelectionStyle:displayStyle:eventStore:",
    "initWithSelectionStyle:displayStyle:entityType:eventStore:",
  ])
    host.method(CHOOSER, false, selector, async (self, args) => {
      const made = Number(await host.send(self, "init"));
      if (made) values.set(made, "selectionStyle", args(Argument.First));
      return made;
    });
  endWhenShown(host, CHOOSER, (self) => values.get(self, "delegate"), "calendarChooserDidCancel:");
}

/** An event that cannot be saved cannot be edited, so the editor reports that it was cancelled. */
function installEditor(host: ServiceHost): void {
  host.hostClass(EDITOR, NAVIGATION);
  const values = installInstanceValues(
    host,
    EDITOR,
    { objects: ["event", "eventStore"], words: { editViewDelegate: 0 } },
    (self) => host.deallocAs(NAVIGATION, self),
  );
  const end = async (self: number): Promise<void> => {
    const delegate = values.get(self, "editViewDelegate");
    if (delegate)
      await host.send(
        delegate,
        "eventEditViewController:didCompleteWithAction:",
        [self, CANCELLED],
        true,
      );
  };
  host.method(EDITOR, false, "cancelEditing", end);
  endWhenShown(
    host,
    EDITOR,
    (self) => values.get(self, "editViewDelegate"),
    "eventEditViewController:didCompleteWithAction:",
    () => [CANCELLED],
  );
}

function installViewer(host: ServiceHost, pages: SystemPages): void {
  host.hostClass(VIEWER, CONTROLLER);
  const values = installInstanceValues(
    host,
    VIEWER,
    {
      objects: ["event"],
      words: { delegate: 0, allowsEditing: 0, allowsCalendarPreview: 0 },
    },
    (self) => host.deallocAs(CONTROLLER, self),
  );
  const lines = async (event: number): Promise<string> => {
    const found: string[] = [];
    for (const name of event ? DETAILS : []) {
      const value = Number(await host.send(event, name));
      if (value) found.push(host.text(Number(await host.send(value, "description"))));
    }
    return found.join("\n");
  };
  pages.install(VIEWER, {
    title: () => Promise.resolve("Event Details"),
    content: async (self) => pages.text(await lines(values.get(self, "event"))),
    done: async (self) => {
      const delegate = values.get(self, "delegate");
      if (delegate)
        await host.send(delegate, "eventViewController:didCompleteWithAction:", [self, DONE], true);
      else await host.send(self, "dismissModalViewControllerAnimated:", [1]);
    },
  });
}

export function installCalendarScreens(host: ServiceHost, pages: SystemPages): void {
  installChooser(host);
  installEditor(host);
  installViewer(host, pages);
}
