import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { ACCOUNTS_ERROR_DOMAIN, AccountError } from "./accounts";
import { replyLater, type ServiceHost } from "./host";

/**
 * The request classes of Social and Twitter: they keep what the app set, and since the device
 * has no account to sign with, performing one reports the same refusal as the account store.
 */
export function installRequest(host: ServiceHost, className: string) {
  host.hostClass(className, "NSObject");
  const values = installInstanceValues(host, className, {
    objects: ["URL", "parameters", "account"],
    words: { requestMethod: 0 },
  });
  host.method(className, false, "performRequestWithHandler:", (_self, args) =>
    replyLater(host, args(Argument.First), () => [
      0,
      0,
      host.error(AccountError.NotFound, ACCOUNTS_ERROR_DOMAIN),
    ]),
  );
  return values;
}
