import { expect, test } from "vite-plus/test";
import { hostMethodEncoding } from "./host-method-types";

test("setters take the type of their property", () => {
  expect(hostMethodEncoding("setAlpha:")).toBe("v@:f");
  expect(hostMethodEncoding("setFrame:")).toBe("v@:{CGRect={CGPoint=ff}{CGSize=ff}}");
  expect(hostMethodEncoding("setHidden:")).toBe("v@:B");
  expect(hostMethodEncoding("setTintColor:")).toBe("v@:@");
});
test("other arguments follow from what the selector calls them", () => {
  expect(hostMethodEncoding("insertObject:atIndex:")).toBe("v@:@i");
  expect(hostMethodEncoding("setObject:forKey:")).toBe("v@:@@");
  expect(hostMethodEncoding("setBackgroundImage:forBarMetrics:")).toBe("v@:@i");
  expect(hostMethodEncoding("objectAtIndex:")).toBe("@@:i");
  expect(hostMethodEncoding("count")).toBe("@@:");
});
