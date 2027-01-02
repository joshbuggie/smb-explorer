/**
 * How a link moves through the folders, passed to `transitionTypes`. The page
 * slides to match: a folder's list comes in from the right, and going back up
 * brings the parent in from the left. The names are also the CSS classes the
 * slides are styled by, in `globals.css`.
 */
export const INTO_FOLDER = ["nav-forward"];
export const UP_A_FOLDER = ["nav-back"];

/** For `<ViewTransition>`: slide with a folder navigation, and stay still otherwise. */
export const FOLDER_SLIDE = {
  "nav-forward": "nav-forward",
  "nav-back": "nav-back",
  default: "none",
};

/** How long the viewer takes to fade out; matches `.viewer-closing` in `globals.css`. */
export const VIEWER_FADE_OUT_MS = 160;
