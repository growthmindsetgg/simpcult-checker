/**
 * The words inside a sign-in transaction ("send and set"): they name the site and say what
 * sending it does, for wallets that show a transaction's data as text. The browser writes them
 * itself and /verify-tx compares them, so both take them from here.
 */
export const signInText = (code: string) => `simpcult.com sign-in. Only send this if you are on simpcult.com now. Code: ${code}`;

/** the form from before. It named no site, so another site could have it sent for its own code: it no longer signs in */
export const oldSignInText = (code: string) => `simpcult:${code}`;
