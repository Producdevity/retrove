import type { UiContext } from "../touch/context";
import { installAccessibilityElement } from "./accessibility-element";
import { installCollation } from "./collation";
import { installInputView } from "./input-view";
import { installKeyCommands } from "./key-command";
import { installMenuController, installMenuItems } from "./menu-controller";
import { installPrintInfo, installPrintPaper } from "./print-info";
import { installPrintFormatters } from "./print-formatters";
import { installPrintLayout } from "./print-layout";

/** Menus, key commands, accessibility elements, collation, input views and the print models. */
export function installInteractionExtras(ctx: UiContext): void {
  installMenuItems(ctx);
  installMenuController(ctx);
  installKeyCommands(ctx);
  installAccessibilityElement(ctx);
  installCollation(ctx);
  installInputView(ctx);
  installPrintInfo(ctx);
  installPrintPaper(ctx);
  installPrintLayout(ctx);
  installPrintFormatters(ctx);
}
