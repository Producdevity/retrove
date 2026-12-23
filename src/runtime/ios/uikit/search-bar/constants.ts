export const CLASS = "UISearchBar";
export const BAR_STYLE_BLACK = 1;
export const CENTERED = 1;
export const Frame = { X: 0, Y: 1, Width: 2, Height: 3 } as const;
export const SEARCH_RETURN_KEY = 6;
export const ROUNDED_BORDER = 3;
export const CLEAR_WHILE_EDITING = 1;
export const FLEXIBLE_WIDTH = 2;
export const ROUNDED_RECT_BUTTON = 1;
export const SEGMENT_NOT_SELECTED = -1;
/** UIKit's metrics for the bar: row, prompt, scope bar, margins and button widths. */
export const Metrics = {
  Row: 44,
  Prompt: 30,
  Scope: 40,
  Margin: 8,
  Field: 30,
  Cancel: 64,
  Icon: 36,
  Segment: 29,
} as const;
export const Shade = { Light: 0.9, Dark: 0.1, Opaque: 1 } as const;
export const Slot = {
  Field: "field",
  Cancel: "cancelButton",
  Bookmark: "bookmarkButton",
  Results: "resultsButton",
  Scope: "scopeControl",
  Prompt: "promptLabel",
  Titles: "scopeButtonTitles",
  Delegate: "delegate",
  Scoped: "selectedScopeButtonIndex",
  Cancels: "showsCancelButton",
  Bookmarks: "showsBookmarkButton",
  ResultsList: "showsSearchResultsButton",
  ScopeBar: "showsScopeBar",
  Style: "barStyle",
  Tint: "barTintColor",
  PromptText: "prompt",
  Display: "displayController",
} as const;
export const Action = {
  Cancel: "_cancelTapped:",
  Bookmark: "_bookmarkTapped:",
  Results: "_resultsTapped:",
  Scope: "_scopeChanged:",
  Changed: "_textChanged:",
} as const;
/** How a bar tells the UISearchDisplayController it belongs to what happens in it. */
export const SET_DISPLAY_CONTROLLER = "_setDisplayController:";
export const DISPLAY_CONTROLLER_EVENTS = {
  Began: "_searchBegan",
  Text: "_searchTextChanged:",
  Scope: "_searchScopeChanged:",
  Cancelled: "_searchCancelled",
} as const;
