import { GuestStorageKey } from "../../../../storage/guest-keys";
import type { FoundationParams } from "./types";

export function bundleIdentifier(ipa: FoundationParams["ipa"]): string {
  const identifier = ipa.info.CFBundleIdentifier;
  return typeof identifier === "string" ? identifier : ipa.bundlePath;
}
export function preferenceDomain(ipa: FoundationParams["ipa"]): string {
  return GuestStorageKey.Preferences + bundleIdentifier(ipa);
}
export function vendorIdentifierKey(ipa: FoundationParams["ipa"]): string {
  return preferenceDomain(ipa) + GuestStorageKey.VendorSuffix;
}
/** Where NSUbiquitousKeyValueStore keeps its values on this device. */
export function cloudStoreKey(ipa: FoundationParams["ipa"]): string {
  return preferenceDomain(ipa) + GuestStorageKey.CloudSuffix;
}
/** Where the persistent domain of a defaults suite is saved. */
export function suitePreferencesKey(ipa: FoundationParams["ipa"], suite: string): string {
  return preferenceDomain(ipa) + GuestStorageKey.SuiteInfix + suite;
}
