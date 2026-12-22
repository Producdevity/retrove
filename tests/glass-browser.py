"""Check the glass setting in Chromium: python tests/glass-browser.py --url http://127.0.0.1:8088"""
import argparse
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

PHONE = {"width": 390, "height": 844}
FIXTURE = Path(__file__).parent / "fixtures" / "threads.ipa"
# Records every WebGL context the page asks for, also ones that are given up again at once.
WATCH = """(() => {
    const seen = window.webgl = [];
    for (const type of [HTMLCanvasElement, OffscreenCanvas]) {
        const original = type.prototype.getContext;
        type.prototype.getContext = function (kind, ...rest) {
            const known = seen.find(entry => entry.canvas === this);
            const context = window.withoutWebGL && /webgl/.test(kind) ? null : original.call(this, kind, ...rest);
            if (/webgl/.test(kind) && !known) seen.push({ canvas: this, context });
            return context;
        };
    }
})()"""
ERRORS = []
LIVE = "() => webgl.filter(({ context }) => context && !context.isContextLost()).length"


def open_page(context, address, level=None):
    page = context.new_page()
    page.on("pageerror", ERRORS.append)
    page.add_init_script(WATCH)
    if level is not None:
        page.add_init_script(f"localStorage.getItem('retrove.glass') ?? localStorage.setItem('retrove.glass', '{level}')")
    page.goto(address)
    return page


def slider(page):
    page.locator("[data-page=settings]").click()
    return page.locator("#glass-level")


def move(page, level):
    page.locator("#glass-level").focus()
    page.keyboard.press("Home")
    for _ in range(level):
        page.keyboard.press("ArrowRight")


def shown(page):
    return page.evaluate("document.documentElement.dataset.glassLevel")


def frosted_needs_no_webgl(browser, url):
    context = browser.new_context(viewport=PHONE, has_touch=True)
    page = open_page(context, url, 0)
    for name in ("activity", "settings", "library"):
        page.locator(f"[data-page={name}]").tap()
        page.wait_for_timeout(500)
    assert page.evaluate("webgl.length") == 0, "the library asked for WebGL"
    page.set_input_files("#empty-import", str(FIXTURE))
    page.locator("#apps button").first.wait_for()
    assert page.evaluate("webgl.length") == 0, "adding an app asked for WebGL"
    page.goto(f"{url}/player.html?app=ios:none")
    page.wait_for_selector("body.failed")
    assert shown(page) == "0"
    assert page.evaluate("webgl.length") == 0, "the player asked for WebGL without a game"
    context.close()


def slider_applies_at_once(browser, url):
    context = browser.new_context(viewport=PHONE, has_touch=True)
    page = open_page(context, url)
    page.evaluate("window.sameLoad = true")
    page.wait_for_function(f"({LIVE})() === 2")
    other = open_page(context, url)
    other.wait_for_function(f"({LIVE})() === 2")
    expect(slider(page)).to_have_value("2")
    asked = page.evaluate("webgl.length")
    for level in ("3", "4"):
        page.locator("#glass-level").press("ArrowRight")
        assert shown(page) == level
    assert page.evaluate("webgl.length") == asked, "another level took a new context"
    move(page, 0)
    assert page.evaluate(LIVE) == 0, "contexts outlived the frosted level"
    assert page.locator(".glass-layer").count() == 0
    other.wait_for_function(f"document.documentElement.dataset.glassLevel === '0' && ({LIVE})() === 0")
    move(page, 4)
    page.wait_for_function(f"({LIVE})() === 2")
    other.wait_for_function(f"({LIVE})() === 2")
    for _ in range(10):
        move(page, 1)
        move(page, 0)
    page.wait_for_timeout(500)
    assert page.evaluate(LIVE) == 0, "quick changes left a context behind"
    assert page.evaluate("window.sameLoad"), "the page reloaded"
    page.reload()
    expect(slider(page)).to_have_value("0")
    assert page.evaluate("webgl.length") == 0
    context.close()


def limits_are_explained(browser, url):
    for feature, words in (("prefers-reduced-transparency", "Reduce Transparency"), ("prefers-reduced-motion", "Reduce Motion")):
        context = browser.new_context(viewport=PHONE)
        page = open_page(context, url)
        page.wait_for_function(f"({LIVE})() === 2")
        control = slider(page)
        session = context.new_cdp_session(page)
        session.send("Emulation.setEmulatedMedia", {"features": [{"name": feature, "value": "reduce"}]})
        expect(control).to_be_disabled()
        expect(control).to_have_value("0")
        expect(page.locator("#glass-level-note")).to_contain_text(words)
        assert page.evaluate(LIVE) == 0
        session.send("Emulation.setEmulatedMedia", {"features": []})
        expect(control).to_be_enabled()
        expect(control).to_have_value("2")
        page.wait_for_function(f"({LIVE})() === 2")
        context.close()
    context = browser.new_context(viewport=PHONE)
    context.add_init_script("window.withoutWebGL = true")
    page = open_page(context, url)
    expect(slider(page)).to_be_disabled()
    expect(page.locator("#glass-level-note")).to_contain_text("This browser can't")
    assert shown(page) == "0"
    context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8088")
    parser.add_argument("--executable")
    options = parser.parse_args()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=options.executable)
        for check in (frosted_needs_no_webgl, slider_applies_at_once, limits_are_explained):
            check(browser, options.url)
            assert not ERRORS, ERRORS
            print("passed:", check.__name__.replace("_", " "), flush=True)
        browser.close()


if __name__ == "__main__":
    main()
