import { estimateTextWidth } from "./umlPrimitives.js";

export const DEFAULT_HEADER_MIN_WIDTH = 96;

/**
 * Formats a message's displayed label, incorporating optional guard conditions.
 */
export function formatMessageLabel(msg) {
  const base = (msg?.label && String(msg.label).trim()) || msg?.interaction || "";
  const guard = msg?.guard && String(msg.guard).trim();
  if (!guard) return base;
  const bracketed = guard.startsWith("[") && guard.endsWith("]") ? guard : `[${guard}]`;
  return base ? `${bracketed} ${base}` : bracketed;
}

/**
 * Computes the header box width for a lifeline based on its label and stereotype role.
 */
export function computeLifelineHeaderWidth(ll) {
  if (Number.isFinite(ll?.headerWidth) && ll.headerWidth > 0) {
    return ll.headerWidth;
  }
  const displayName = ll?.label || ll?.name || ll?.id || "";
  const nameW = estimateTextWidth(displayName, 13, true) + 28;
  const stereoW =
    ll?.role && ll.role !== "participant" && ll.role !== "actor"
      ? estimateTextWidth(`«${ll.role}»`, 10.5, false) + 24
      : 0;
  return Math.max(DEFAULT_HEADER_MIN_WIDTH, nameW, stereoW);
}
