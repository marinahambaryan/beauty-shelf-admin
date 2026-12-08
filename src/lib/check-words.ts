/**
 * Words the product check (lib/product-check.ts, server only) and the page (components/
 * import-list.tsx, in the browser) both need. Kept apart so the page doesn't pull in server code.
 */

/** Settled once the admin picks a category. */
export const CATEGORY_UNKNOWN = "Choose its category: it couldn’t be worked out.";
