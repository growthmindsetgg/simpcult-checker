/** The bug report reward and its limits (safe on client and server). */

/** paid once when an admin approves a report: flat, never multiplied */
export const BUG_REWARD = 10_000;
/** reports one wallet may have waiting */
export const BUG_OPEN_MAX = 3;
/** reports one wallet may send in a UTC day */
export const BUG_DAY_MAX = 3;
/** reports waiting from everyone together, so the review pile stays readable */
export const BUG_QUEUE_MAX = 100;
export const BUG_WHAT = { min: 20, max: 2000 } as const;
export const BUG_WHERE = { min: 2, max: 80 } as const;
