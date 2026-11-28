/**
 * `qrcode` arrives as a WalletConnect dependency (no @types package installed, and it isn't a
 * direct dependency). Only the call /join makes is typed here.
 */
declare module "qrcode" {
  export function create(
    text: string,
    options?: { errorCorrectionLevel?: "L" | "M" | "Q" | "H" },
  ): { modules: { size: number; get(row: number, col: number): number | boolean } };
}
