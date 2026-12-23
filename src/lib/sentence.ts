/**
 * Some messages (the server's, and the games' shared rules) arrive in lowercase. This sets them in
 * sentence case where they are shown: a capital at the start and after a full stop, nothing else.
 */
export const sentence = (text: string) => text.replace(/(^|[.!?]\s+)([a-z])/g, (_m, before: string, c: string) => before + c.toUpperCase());
