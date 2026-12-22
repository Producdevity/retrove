import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { crashIssue } from "./issue";
import { IssueField, LOGIN_LIMIT, loginLength, TEMPLATE } from "./link";
import { EXECUTABLE, FAULT, sampleReport } from "./sample-session";

const GITHUB_LIMIT = 8195;
const EVENTS = 150;
const MISSING = 600;
const form = readFileSync(
  new URL(`../../../.github/ISSUE_TEMPLATE/${TEMPLATE}`, import.meta.url),
  "utf8",
);
const query = (link = ""): URLSearchParams => new URL(link).searchParams;
function longReport(text: string, name = "Angry Birds"): string {
  return sampleReport({
    name,
    end: "failed",
    record: (recorder) => {
      for (let index = 0; index < EVENTS; index++)
        recorder.event("warn", "files", `Step ${index} ${text}`, { path: text });
      const missing = Array.from({ length: MISSING }, (_, index) => `_missing${index}`);
      recorder.event("debug", "linker", "Unresolved imports", missing.join("\n"));
    },
  });
}

describe("the link to a new issue", () => {
  it("only fills in fields the form has, and knows all of them", () => {
    const ids = [...form.matchAll(/^ {4}id: (\S+)$/gmu)].map((match) => match[1]);
    expect(ids).toEqual(Object.values(IssueField));
    const link = crashIssue(sampleReport({ end: "failed" }))?.link;
    const names = [...query(link).keys()].filter((key) => key !== "template" && key !== "title");
    expect(names).toEqual(ids.filter((id) => id !== IssueField.Happened));
  });
  it("fills in the game, its build and the browser", () => {
    const values = query(crashIssue(sampleReport({ end: "failed" }))?.link);
    expect(Object.fromEntries([...values].filter(([key]) => key !== IssueField.Log))).toEqual({
      template: TEMPLATE,
      title: "Crash: Angry Birds 1.4.0, missing _absent",
      game: "Angry Birds",
      version: "1.4.0",
      bundle: "com.example.birds",
      sha256: EXECUTABLE,
      build: "abc1234",
      browser: "Safari 17.5 on iPhone, iOS 17.5",
    });
    expect(values.get(IssueField.Log)).toContain(FAULT);
  });
  it("leaves a short log whole", () => {
    expect(query(crashIssue(sampleReport({ end: "failed" }))?.link).get("log")).not.toMatch(
      / cut$|Shortened/mu,
    );
  });
  it.each([
    ["plain text", "reading the level data", "Angry Birds"],
    ["Japanese", "怒りの鳥の冒険", "怒りの鳥".repeat(EVENTS)],
    ["emoji", "🐦🐷💥", "🐦".repeat(EVENTS)],
    ["Arabic", "الطيور الغاضبة", "الطيور"],
    ["characters that grow when encoded", `"%&+#?=[]{}<>\\`, "100% & more"],
    ["one endless line", "x".repeat(GITHUB_LIMIT), "Angry Birds"],
  ])("stays within GitHub's limits with %s, and says it was cut", (_, text, name) => {
    const link = crashIssue(longReport(text, name))?.link ?? "",
      log = query(link).get("log") ?? "";
    expect(link).toMatch(/^[\x21-\x7e]+$/u);
    expect(link.length).toBeLessThan(GITHUB_LIMIT);
    expect(loginLength(link)).toBeLessThanOrEqual(LOGIN_LIMIT);
    expect(log.startsWith(`Error\n${FAULT}`)).toBe(true);
    expect(log).toMatch(/\d+ (?:more|earlier) cut/u);
    expect(log.endsWith("[Shortened to fit in the link]")).toBe(true);
    expect(`${log}${query(link).get("title")}`).not.toContain("\ufffd");
  });
  it("measures the login address the way GitHub writes it", () => {
    const address = "https://github.com/a?b=c+d%20é_~.-";
    const login = `https://github.com/login?return_to=${encodeURIComponent(address.replace("é", ""))}`;
    expect(loginLength(address.replace("é", ""))).toBe(login.length);
  });
  it("keeps the last steps, not the first", () => {
    const log = query(crashIssue(longReport("reading"))?.link).get("log") ?? "";
    expect(log).toContain(`Step ${EVENTS - 1} reading`);
    expect(log).not.toContain("Step 0 reading");
  });
});
