import { expect, it } from "vite-plus/test";
import { offeredChallenges, strongest } from "./challenges";
import { digestHeader } from "./credentials";
import { HttpMessage } from "./http-message";

it("answers the digest example of RFC 2617", () => {
  const response = HttpMessage.response(401, "Unauthorized", "HTTP/1.1");
  response.setHeader(
    "WWW-Authenticate",
    'Basic realm="old", Digest realm="testrealm@host.com", qop="auth,auth-int", ' +
      'nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="5ccc069c403ebaf9f0171e9517f40e41"',
  );
  const challenge = strongest(offeredChallenges(response));
  expect(challenge?.scheme).toBe("Digest");
  if (!challenge) return;
  const request = HttpMessage.request("GET", "http://www.nowhere.org/dir/index.html", "HTTP/1.1");
  const header = digestHeader(request, challenge, "Mufasa", "Circle Of Life", 1, "0a4f113b");
  expect(header).toContain('response="6629fae49393a05397450978507c4ef1"');
  expect(header).toContain('uri="/dir/index.html"');
  expect(header).toContain("nc=00000001");
  expect(header).toContain('opaque="5ccc069c403ebaf9f0171e9517f40e41"');
});
