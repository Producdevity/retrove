export const CLASS = "UIPageViewController";
export const SCROLL_CLASS = "UIScrollView";
export const VIEW_CLASS = "UIView";
export const CONTROL_CLASS = "UIPageControl";
export const Style = { PageCurl: 0, Scroll: 1 } as const;
export const Orientation = { Horizontal: 0, Vertical: 1 } as const;
export const Direction = { Forward: 0, Reverse: 1 } as const;
export const Spine = { None: 0, Min: 1, Mid: 2, Max: 3 } as const;
export const Option = {
  Spine: "UIPageViewControllerOptionSpineLocationKey",
  Spacing: "UIPageViewControllerOptionInterPageSpacingKey",
} as const;
export const FLEXIBLE_SIZE = 18;
export const INDICATOR_HEIGHT = 37;
export const Frame = { X: 0, Y: 1, Width: 2, Height: 3 } as const;
export const Source = {
  Before: "pageViewController:viewControllerBeforeViewController:",
  After: "pageViewController:viewControllerAfterViewController:",
  Count: "presentationCountForPageViewController:",
  Index: "presentationIndexForPageViewController:",
} as const;
export const Notice = {
  Will: "pageViewController:willTransitionToViewControllers:",
  Did: "pageViewController:didFinishAnimating:previousViewControllers:transitionCompleted:",
} as const;
