import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { replyLater, type ServiceHost } from "./host";

export const ACCOUNTS_ERROR_DOMAIN = "com.apple.accounts";
const DOMAIN = ACCOUNTS_ERROR_DOMAIN;
/** ACErrorCode values. */
export const AccountError = { NotFound: 6, PermissionDenied: 7 } as const;
const Class = {
  Account: "ACAccount",
  Credential: "ACAccountCredential",
  Store: "ACAccountStore",
  Type: "ACAccountType",
} as const;
export const AccountSymbols: Readonly<Record<string, string>> = {
  _ACAccountTypeIdentifierTwitter: "com.apple.twitter",
  _ACAccountTypeIdentifierFacebook: "com.apple.facebook",
  _ACErrorDomain: DOMAIN,
};

/** Accounts on a device where the user has added none: access is refused and lists are empty. */
export function installAccounts(host: ServiceHost): void {
  for (const name of Object.values(Class)) host.hostClass(name, "NSObject");
  const typeClass = host.hostClass(Class.Type, "NSObject");
  const types = installInstanceValues(host, Class.Type, {
    objects: ["identifier", "accountTypeDescription"],
    words: { accessGranted: 0 },
  });
  const accounts = installInstanceValues(host, Class.Account, {
    objects: ["accountType", "credential", "username", "accountDescription", "identifier"],
  });
  const credentials = installInstanceValues(host, Class.Credential, { objects: ["oauthToken"] });
  host.method(Class.Account, false, "initWithAccountType:", async (self, args) => {
    await accounts.hold(self, "accountType", args(Argument.First));
    return self;
  });
  host.method(Class.Credential, false, "initWithOAuthToken:tokenSecret:", async (self, args) => {
    await credentials.hold(self, "oauthToken", args(Argument.First));
    return self;
  });
  host.method(Class.Store, false, "init", (self) => self);
  host.method(Class.Store, false, "accounts", () => host.array([]));
  host.method(Class.Store, false, "accountsWithAccountType:", () => host.array([]));
  host.method(Class.Store, false, "accountWithIdentifier:", () => 0);
  host.method(Class.Store, false, "accountTypeWithAccountTypeIdentifier:", async (_self, args) => {
    const type = host.autorelease(host.alloc(typeClass));
    await types.hold(type, "identifier", args(Argument.First));
    return type;
  });
  const refuse = (block: number, code: number) =>
    replyLater(host, block, () => [0, host.error(code, DOMAIN)]);
  host.method(
    Class.Store,
    false,
    "requestAccessToAccountsWithType:withCompletionHandler:",
    (_self, args) => refuse(args(Argument.Second), AccountError.NotFound),
  );
  host.method(
    Class.Store,
    false,
    "requestAccessToAccountsWithType:options:completion:",
    (_self, args) => refuse(args(Argument.Third), AccountError.NotFound),
  );
  host.method(Class.Store, false, "saveAccount:withCompletionHandler:", (_self, args) =>
    refuse(args(Argument.Second), AccountError.PermissionDenied),
  );
}
