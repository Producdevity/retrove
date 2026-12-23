import type { Plugin } from "vite-plus";

const CHARSET = '<meta charset="utf-8" />';

/**
 * Runs inline in the pages, so it uses nothing from outside. An update can take away the scripts
 * of a page that is loading; the page then loads again, once, and otherwise says that it failed.
 */
export function reloadOnce(): void {
  const RELOADED = "retrove.reloaded";
  const isPageScript = ({ target }: Event): boolean =>
    target instanceof HTMLScriptElement && target.type === "module";
  const forget = (): void => {
    try {
      sessionStorage.removeItem(RELOADED);
    } catch {
      // Then nothing was remembered either.
    }
  };
  const mayReload = (): boolean => {
    try {
      if (sessionStorage.getItem(RELOADED)) return false;
      sessionStorage.setItem(RELOADED, "1");
      return sessionStorage.getItem(RELOADED) !== null;
    } catch {
      return false;
    }
  };
  const explain = (): void => {
    const notice = document.querySelector<HTMLElement>("#error, #status");
    if (!notice) return;
    notice.textContent = "Retrove could not load. Check your connection, then open it again.";
    notice.hidden = false;
    document.querySelector("#detail")?.remove();
  };
  document.addEventListener(
    "error",
    (event) => {
      if (!isPageScript(event)) return;
      if (mayReload()) return location.reload();
      forget();
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", explain);
      else explain();
    },
    true,
  );
  document.addEventListener("load", (event) => isPageScript(event) && forget(), true);
}

/** Puts `reloadOnce` before the scripts of every page. */
export function reloadsOnce(): Plugin {
  return {
    name: "retrove-reload-once",
    transformIndexHtml(html) {
      if (!html.includes(CHARSET)) throw new Error("A page does not start with its charset.");
      return html.replace(
        CHARSET,
        () => `${CHARSET}\n    <script>(${reloadOnce.toString()})();</script>`,
      );
    },
  };
}
