import { Argument } from "../objc/host";
import { installComposer } from "./composer";
import type { ServiceHost } from "./host";
import { installRequest } from "./requests";

const COMPOSER = "TWTweetComposeViewController";
const REQUEST = "TWRequest";

/** The tweet composer and request on a device with no Twitter account. */
export function installTweetComposer(host: ServiceHost): void {
  installComposer(host, COMPOSER);
  host.method(COMPOSER, true, "canSendTweet", () => 0);
  const requests = installRequest(host, REQUEST);
  host.method(REQUEST, false, "initWithURL:parameters:requestMethod:", async (self, args) => {
    await requests.hold(self, "URL", args(Argument.First));
    await requests.hold(self, "parameters", args(Argument.Second));
    requests.set(self, "requestMethod", args(Argument.Third));
    return self;
  });
  host.method(REQUEST, false, "signedURLRequest", () => 0);
  host.method(REQUEST, false, "addMultiPartData:withName:type:", () => undefined);
}
