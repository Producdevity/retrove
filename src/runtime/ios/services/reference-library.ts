import { installInstanceValues } from "../objc/instance-values";
import { holdCopy, type ServiceHost } from "./host";
import { Argument } from "../objc/host";

const CLASS = "UIReferenceLibraryViewController";
const PARENT = "UIViewController";

/**
 * The system dictionary on a device with none: no term has a definition, and a lookup that is
 * shown anyway finds nothing and closes.
 */
export function installReferenceLibrary(host: ServiceHost): void {
  host.hostClass(CLASS, PARENT);
  host.method(CLASS, true, "dictionaryHasDefinitionForTerm:", () => 0);
  const values = installInstanceValues(host, CLASS, { objects: [] }, (self) =>
    host.deallocAs(PARENT, self),
  );
  host.method(CLASS, false, "initWithTerm:", async (self, args) => {
    await holdCopy(host, values, self, "term", args(Argument.First));
    return self;
  });
  host.method(CLASS, false, "viewDidAppear:", (self) => {
    host.later(async () => {
      await host.send(self, "dismissModalViewControllerAnimated:", [1]);
    });
  });
}
