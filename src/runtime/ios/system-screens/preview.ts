import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import type { ServiceHost } from "../services/host";
import type { SystemPage, SystemPages } from "./page";

const PREVIEW = "QLPreviewController";
const CONTROLLER = "UIViewController";
const INDEX = "currentPreviewItemIndex";
const IMAGES = new Set(["png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "ico"]);
const PLAIN = new Set(["txt", "text", "csv", "xml", "log"]);
const UTF8 = 4;
/** UIViewContentModeScaleAspectFit. */
const ASPECT_FIT = 1;

interface PreviewItem {
  readonly item: number;
  readonly url: number;
  readonly path: number;
  readonly extension: string;
}

/** How each kind of file is shown. */
function previews(host: ServiceHost, pages: SystemPages) {
  const object = async (self: number, selector: string, args: number[] = []) =>
    self ? Number(await host.send(self, selector, args)) : 0;
  const text = async (self: number, selector: string) => {
    const value = await object(self, selector);
    return value ? host.text(value) : "";
  };
  const describe = async (item: number): Promise<PreviewItem> => {
    const url = await object(item, "previewItemURL");
    const extension = (await text(url, "pathExtension")).toLowerCase();
    return { item, url, path: await object(url, "path"), extension };
  };
  const title = async (item: number): Promise<string> => {
    const named = Number(await host.send(item, "previewItemTitle", [], true));
    return (
      (named && host.text(named)) || text(await object(item, "previewItemURL"), "lastPathComponent")
    );
  };
  const content = async ({ item, path, extension }: PreviewItem): Promise<number> => {
    if (IMAGES.has(extension)) {
      const image = await object(host.classNamed("UIImage"), "imageWithContentsOfFile:", [path]);
      if (image) {
        const view = await pages.make("UIImageView", "initWithImage:", [image]);
        await host.send(view, "setContentMode:", [ASPECT_FIT]);
        return view;
      }
    }
    if (PLAIN.has(extension)) {
      const read = await object(
        host.classNamed("NSString"),
        "stringWithContentsOfFile:encoding:error:",
        [path, UTF8, 0],
      );
      if (read) return pages.text(host.text(read));
    }
    return pages.text(item ? await title(item) : "");
  };
  return { object, describe, title, content };
}

/** QLPreviewController for pictures and plain text; any other file shows its name, as iOS does. */
export function installPreview(host: ServiceHost, pages: SystemPages): void {
  const { object, describe, title, content } = previews(host, pages);
  host.hostClass(PREVIEW, CONTROLLER);
  const values = installInstanceValues(
    host,
    PREVIEW,
    { words: { dataSource: 0, delegate: 0, [INDEX]: 0 } },
    (self) => host.deallocAs(CONTROLLER, self),
  );
  const current = async (self: number): Promise<number> => {
    const source = values.get(self, "dataSource"),
      count = await object(source, "numberOfPreviewItemsInPreviewController:", [self]),
      index = values.get(self, INDEX);
    if (index >= count) return 0;
    return object(source, "previewController:previewItemAtIndex:", [self, index]);
  };
  const page: SystemPage = {
    title: async (self) => {
      const item = await current(self);
      return item ? title(item) : "";
    },
    content: async (self) => {
      const item = await current(self);
      return item ? content(await describe(item)) : pages.text("");
    },
    done: async (self) => {
      const tell = async (selector: string) => {
        const delegate = values.get(self, "delegate");
        if (delegate) await host.send(delegate, selector, [self], true);
      };
      await tell("previewControllerWillDismiss:");
      await host.send(self, "dismissModalViewControllerAnimated:", [1]);
      await tell("previewControllerDidDismiss:");
    },
  };
  pages.install(PREVIEW, page);
  // QuickLook makes every NSURL a preview item: the file it names.
  host.method("NSURL", false, "previewItemURL", (self) => self);
  host.method("NSURL", false, "previewItemTitle", () => 0);
  host.method(PREVIEW, true, "canPreviewItem:", async (_self, args) => {
    const { extension } = await describe(args(Argument.First));
    return Number(IMAGES.has(extension) || PLAIN.has(extension));
  });
  host.method(PREVIEW, false, "currentPreviewItem", current);
  host.method(PREVIEW, false, "setCurrentPreviewItemIndex:", async (self, args) => {
    values.set(self, INDEX, args(Argument.First));
    await pages.refresh(self, page);
  });
  host.method(PREVIEW, false, "setDataSource:", async (self, args) => {
    values.set(self, "dataSource", args(Argument.First));
    await pages.refresh(self, page);
  });
  for (const selector of ["reloadData", "refreshCurrentPreviewItem"])
    host.method(PREVIEW, false, selector, (self) => pages.refresh(self, page));
}
