import "server-only";
import { BaseError, ContractFunctionRevertedError, ContractFunctionZeroDataError } from "viem";

const CHAIN_TIMEOUT_MS = 2000;

/**
 * True only when the chain itself says no: the contract reverts (NoSuchProposal past the last id), or there
 * is no contract at that address. A slow or failing RPC is not a no: the page renders and the browser
 * keeps trying, so nothing ever waits longer than two seconds here.
 */
export async function refused(read: Promise<unknown>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), CHAIN_TIMEOUT_MS);
  });
  const said = read.then(
    () => false,
    (e) => e instanceof BaseError && !!e.walk((x) => x instanceof ContractFunctionRevertedError || x instanceof ContractFunctionZeroDataError),
  );
  const out = await Promise.race([said, late]);
  clearTimeout(timer);
  return out;
}
