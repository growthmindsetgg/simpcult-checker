import type { MouseEvent } from "react";

/**
 * `onMouseDown` for a group of small keys (the stake, the ones at the side): a mouse click doesn't take
 * the keyboard's focus, so Space still plays the next round instead of pressing that key again. Tab
 * reaches them as ever. A dialog opened from the group sends its clicks through here too (React's
 * tree, not the page's): those are left alone.
 */
export function keepFocus(e: MouseEvent<HTMLElement>) {
  if (e.currentTarget.contains(e.target as Node)) e.preventDefault();
}
