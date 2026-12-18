import { CheckingType } from "./text-checking-types";

export interface Detection {
  readonly type: bigint;
  /** The URL text for a link, the number as written for a phone number. */
  readonly value: string;
}
export interface Detected {
  readonly location: number;
  readonly length: number;
  readonly detection: Detection;
}
const LINK =
  /\b(?:[a-z][a-z\d+.-]*:\/\/[^\s<>"']+|www\.[^\s<>"']+|[\w.+-]+@[a-z\d-]+(?:\.[a-z\d-]+)+)/giu;
const PHONE = /(?<![\w+.])\+?\(?\d[\d\s().-]{5,18}\d(?![\w])/gu;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}]+$/u;
const SCHEME = /^[a-z][a-z\d+.-]*:\/\//iu;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;
const NOT_DIGIT = /\D/gu;
const MIN_PHONE_DIGITS = 7;
const MAX_PHONE_DIGITS = 15;

function linkTarget(text: string): string {
  if (SCHEME.test(text)) return text;
  return text.includes("@") && !text.startsWith("www.") ? `mailto:${text}` : `http://${text}`;
}
function find(
  pattern: RegExp,
  text: string,
  base: number,
  type: bigint,
  accept: (value: string) => boolean,
): Detected[] {
  const found: Detected[] = [];
  for (const match of text.matchAll(pattern)) {
    const value = match[0].replace(TRAILING_PUNCTUATION, "");
    if (!accept(value)) continue;
    found.push({
      location: base + match.index,
      length: value.length,
      detection: { type, value: type === CheckingType.Link ? linkTarget(value) : value },
    });
  }
  return found;
}
const isPhone = (value: string): boolean => {
  const digits = value.replace(NOT_DIGIT, "").length;
  return digits >= MIN_PHONE_DIGITS && digits <= MAX_PHONE_DIGITS && !ISO_DATE.test(value);
};
const overlaps = (a: Detected, b: Detected) =>
  a.location < b.location + b.length && b.location < a.location + a.length;

/** Detections of the requested kinds inside `text[location, location + length)`, in order. */
export function detect(types: bigint, text: string, location: number, length: number): Detected[] {
  const slice = text.slice(location, location + length);
  const links =
    types & CheckingType.Link
      ? find(LINK, slice, location, CheckingType.Link, (value) => URL.canParse(linkTarget(value)))
      : [];
  const phones =
    types & CheckingType.PhoneNumber
      ? find(PHONE, slice, location, CheckingType.PhoneNumber, isPhone).filter(
          (phone) => !links.some((link) => overlaps(phone, link)),
        )
      : [];
  return [...links, ...phones].sort((a, b) => a.location - b.location);
}
