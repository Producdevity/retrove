export const StoryboardClass = {
  Storyboard: "UIStoryboard",
  Segue: "UIStoryboardSegue",
  HandlerSegue: "UIStoryboardSegueWithHandler",
  Template: "UIStoryboardSegueTemplate",
  Push: "UIStoryboardPushSegue",
  Modal: "UIStoryboardModalSegue",
  Show: "UIStoryboardShowSegue",
  ShowDetail: "UIStoryboardShowDetailSegue",
  Replace: "UIStoryboardReplaceSegue",
  Popover: "UIStoryboardPopoverSegue",
  Unwind: "UIStoryboardUnwindSegue",
} as const;

/** The segue a compiled template class stands for, when the template names no segue class. */
export const TEMPLATE_SEGUES: ReadonlyMap<string, string> = new Map([
  ["UIStoryboardPushSegueTemplate", StoryboardClass.Push],
  ["UIStoryboardModalSegueTemplate", StoryboardClass.Modal],
  ["UIStoryboardPresentationSegueTemplate", StoryboardClass.Modal],
  ["UIStoryboardShowSegueTemplate", StoryboardClass.Show],
  ["UIStoryboardShowDetailSegueTemplate", StoryboardClass.ShowDetail],
  ["UIStoryboardReplaceSegueTemplate", StoryboardClass.Replace],
  ["UIStoryboardPopoverSegueTemplate", StoryboardClass.Popover],
  ["UIStoryboardPopoverPresentationSegueTemplate", StoryboardClass.Popover],
  ["UIStoryboardUnwindSegueTemplate", StoryboardClass.Unwind],
]);

/** The segue an action-style template selects by the UIViewController method it calls. */
export const ACTION_SEGUES: ReadonlyMap<string, string> = new Map([
  ["showViewController:sender:", StoryboardClass.Show],
  ["showDetailViewController:sender:", StoryboardClass.ShowDetail],
  ["presentViewController:animated:completion:", StoryboardClass.Modal],
  ["pushViewController:animated:", StoryboardClass.Push],
]);

export const Key = {
  Templates: "UIStoryboardSegueTemplates",
  ExternalObjects: "UIExternalObjectsTableForViewLoading",
  Identifier: "UIIdentifier",
  Destination: "UIDestinationViewControllerIdentifier",
  Action: "UIActionName",
  SegueClass: "UISegueClassName",
} as const;

export const STORYBOARD_PLACEHOLDER = "UIStoryboardPlaceholder";
export const YES = 1;
