import { AddressKey } from "./constants";

/** Countries that write the postal code in front of the city. */
const CODE_FIRST = new Set(
  "at be bg br ch cz de dk ee es fi fr gr hr hu is it li lt lu mc nl no pl pt ro rs se si sk tr".split(
    " ",
  ),
);

/** The lines of a postal address in the order its country writes them. */
export function formatAddress(address: ReadonlyMap<string, string>, addCountry: boolean): string {
  const part = (key: string): string => address.get(key)?.trim() ?? "";
  const code = part(AddressKey.CountryCode);
  const [city, state, zip] = [AddressKey.City, AddressKey.State, AddressKey.ZIP].map(part);
  const place = CODE_FIRST.has(code.toLowerCase()) ? [zip, city, state] : [city, state, zip];
  let country = part(AddressKey.Country);
  if (!country && addCountry && /^[a-z]{2}$/iu.test(code))
    country = new Intl.DisplayNames("en", { type: "region" }).of(code.toUpperCase()) ?? "";
  return [part(AddressKey.Street), place.filter(Boolean).join(" "), country]
    .filter(Boolean)
    .join("\n");
}
