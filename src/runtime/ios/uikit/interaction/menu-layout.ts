export type Rect = readonly [x: number, y: number, width: number, height: number];
export const ZERO_RECT: Rect = [0, 0, 0, 0];
export const MenuNotification = {
  WillShow: "UIMenuControllerWillShowMenuNotification",
  DidShow: "UIMenuControllerDidShowMenuNotification",
  WillHide: "UIMenuControllerWillHideMenuNotification",
  DidHide: "UIMenuControllerDidHideMenuNotification",
  FrameChanged: "UIMenuControllerMenuFrameDidChangeNotification",
} as const;
/** UIMenuControllerArrowDirection. */
export const MenuArrow = { Default: 0, Up: 1, Down: 2, Left: 3, Right: 4 } as const;
/** Nominal layout of the menu bar, which is never drawn: one button per action. */
const Layout = { Height: 40, ButtonWidth: 72, Padding: 8, Arrow: 10 } as const;
const HALF = 2;

/** Where the menu sits around `target` (in window coordinates) for the requested arrow. */
export function menuFrameFor(
  target: Rect,
  buttons: number,
  arrow: number,
  screenWidth: number,
): Rect {
  const [x, y, width, height] = target;
  const menuWidth = buttons * Layout.ButtonWidth + Layout.Padding * HALF;
  const centered = Math.min(
    Math.max(x + width / HALF - menuWidth / HALF, 0),
    screenWidth - menuWidth,
  );
  const above = y - Layout.Height - Layout.Arrow;
  const below = y + height + Layout.Arrow;
  const middle = y + height / HALF - Layout.Height / HALF;
  switch (arrow) {
    case MenuArrow.Up:
      return [centered, below, menuWidth, Layout.Height];
    case MenuArrow.Left:
      return [x + width + Layout.Arrow, middle, menuWidth, Layout.Height];
    case MenuArrow.Right:
      return [x - menuWidth - Layout.Arrow, middle, menuWidth, Layout.Height];
    default:
      return [
        centered,
        arrow === MenuArrow.Default && above < 0 ? below : above,
        menuWidth,
        Layout.Height,
      ];
  }
}
