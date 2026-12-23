// Text that somebody else wrote (a token's name, a proposal, a contract's error) can hold characters
// nobody sees, or ones that turn the words around them back to front. On a page where people read
// before they sign, those have to go.

/** one line, without control, invisible or direction-changing characters */
export const clean = (s: string) => s.replace(/\p{C}/gu, "");

/** longer text: line breaks stay, and so does the joiner that emoji are built with */
export const cleanText = (s: string) => s.replace(/[^\P{C}\n\t\u200d]/gu, "");
