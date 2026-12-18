import { PATH_LIMIT } from "./constants";

const ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const PLACEHOLDER = "X";
export const MIN_PLACEHOLDERS = 6;
export const TEMPORARY_ATTEMPTS = 62;

export function randomText(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (byte) => ALPHABET.charAt(byte % ALPHABET.length)).join("");
}

/** Replaces the run of X before `suffix` bytes at the end of a template; undefined when it has fewer than six. */
export function fillTemplate(template: string, suffix: number): string | undefined {
  const end = template.length - suffix;
  if (end < MIN_PLACEHOLDERS || template.length >= PATH_LIMIT) return undefined;
  let start = end;
  while (start > 0 && template.charAt(start - 1) === PLACEHOLDER) start--;
  if (end - start < MIN_PLACEHOLDERS) return undefined;
  return template.slice(0, start) + randomText(end - start) + template.slice(end);
}
