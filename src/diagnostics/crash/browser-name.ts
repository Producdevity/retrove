export interface BrowserFacts {
  readonly userAgent: string;
  readonly touchPoints: number;
  /** Running from the home screen or as an installed app. */
  readonly installed: boolean;
}
/** Order matters: Edge and Opera also call themselves Chrome, and all of them Safari. */
const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/(?:Edg|EdgiOS|EdgA)\/(\d+(?:\.\d+)?)/u, "Edge"],
  [/OPR\/(\d+(?:\.\d+)?)/u, "Opera"],
  [/SamsungBrowser\/(\d+(?:\.\d+)?)/u, "Samsung Internet"],
  [/(?:Firefox|FxiOS)\/(\d+(?:\.\d+)?)/u, "Firefox"],
  [/(?:Chrome|CriOS)\/(\d+)/u, "Chrome"],
  [/Version\/(\d+(?:\.\d+)*).*Safari/u, "Safari"],
];
const APPLE_VERSION = /\bOS (\d+(?:_\d+)+) like Mac/u;
/** Safari 26 and later always report iOS 18.6 or 18.7. */
const FROZEN_IOS = /^18\.[67]/u;
/** Chrome reports Android 10 for every version. */
const FROZEN_ANDROID = "10";

function appleSystem(device: string, userAgent: string): string {
  const version = APPLE_VERSION.exec(userAgent)?.[1]?.replaceAll("_", ".");
  if (!version) return device;
  return `${device}, iOS ${version}${FROZEN_IOS.test(version) ? " or later" : ""}`;
}
function system({ userAgent, touchPoints }: BrowserFacts): string {
  if (/iPad/u.test(userAgent)) return appleSystem("iPad", userAgent);
  if (/iPhone|iPod/u.test(userAgent)) return appleSystem("iPhone", userAgent);
  // iPadOS asks for desktop pages with a Mac's user agent, but no Mac has a touch screen.
  if (/Macintosh/u.test(userAgent)) return touchPoints > 1 ? "iPad" : "Mac";
  const android = /Android (\d+)/u.exec(userAgent)?.[1];
  if (/Android/u.test(userAgent))
    return android && android !== FROZEN_ANDROID ? `Android ${android}` : "Android";
  if (/Windows/u.test(userAgent)) return "Windows";
  if (/CrOS/u.test(userAgent)) return "ChromeOS";
  return /Linux/u.test(userAgent) ? "Linux" : "an unknown system";
}

/** The browser and system versions that matter for a crash, without the full user agent. */
export function browserName(facts: BrowserFacts): string {
  let browser = "";
  for (const [pattern, name] of BROWSERS) {
    const version = pattern.exec(facts.userAgent)?.[1];
    if (!version) continue;
    browser = `${name} ${version} on `;
    break;
  }
  return `${browser}${system(facts)}${facts.installed ? ", installed app" : ""}`;
}
