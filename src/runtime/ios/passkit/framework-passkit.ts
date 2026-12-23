import { selfNamed, type FrameworkExports, type FrameworkHost } from "../frameworks/framework";
import { emptyGetters, idleMethods } from "../frameworks/helpers";
import { Argument } from "../objc/host";
import { delegateAccessors, replyLater } from "../services/host";

const OBJECT = "PKObject";
const PASS = "PKPass";
const LIBRARY = "PKPassLibrary";
const CONTROLLER = "PKAddPassesViewController";
const ERROR_DOMAIN = "PKPassKitErrorDomain";
/** PKInvalidSignature: nothing here can check who signed a pass. */
const INVALID_SIGNATURE = 3;
/** PKPassLibraryDidCancelAddPasses. */
const ADDING_CANCELLED = 2;

/** PassKit on a device without Passbook, as an iPad has it: no pass can be made or kept. */
export function install({ core, service: host }: FrameworkHost): FrameworkExports {
  host.hostClass(OBJECT, "NSObject");
  host.hostClass(PASS, OBJECT);
  host.hostClass(LIBRARY, "NSObject");
  host.hostClass(CONTROLLER, "UIViewController");
  const none = async (self: number): Promise<number> => {
    await host.release(self);
    return 0;
  };
  host.method(PASS, false, "initWithData:error:", (self, args) => {
    const error = args(Argument.Second);
    if (error) core.memory.write(error, host.error(INVALID_SIGNATURE, ERROR_DOMAIN));
    return none(self);
  });
  emptyGetters(
    host,
    PASS,
    `authenticationToken icon localizedDescription localizedName localizedValueForFieldKey:
     organizationName passTypeIdentifier passURL relevantDate serialNumber userInfo webServiceURL`,
  );
  host.method(LIBRARY, true, "isPassLibraryAvailable", () => 0);
  for (const selector of ["passes", "passesWithReaderIdentifier:"])
    host.method(LIBRARY, false, selector, () => host.array([]));
  emptyGetters(
    host,
    LIBRARY,
    "containsPass: passWithPassTypeIdentifier:serialNumber: replacePassWithPass:",
  );
  idleMethods(host, LIBRARY, "removePass:");
  host.method(LIBRARY, false, "addPasses:withCompletionHandler:", (_self, args) =>
    replyLater(host, args(Argument.Second), () => [ADDING_CANCELLED]),
  );
  for (const selector of ["initWithPass:", "initWithPasses:"])
    host.method(CONTROLLER, false, selector, none);
  delegateAccessors(host, CONTROLLER, new Map());
  return {
    strings: new Map(
      selfNamed(
        `${ERROR_DOMAIN} PKPassLibraryAddedPassesUserInfoKey PKPassLibraryDidChangeNotification
         PKPassLibraryPassTypeIdentifierUserInfoKey PKPassLibraryRemovedPassInfosUserInfoKey
         PKPassLibraryReplacementPassesUserInfoKey PKPassLibrarySerialNumberUserInfoKey`,
      ),
    ),
  };
}
