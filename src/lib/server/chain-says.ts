import "server-only";
import { BaseError, ContractFunctionRevertedError, ContractFunctionZeroDataError } from "viem";

const CHAIN_TIMEOUT_MS = 2000;

/**
 * Asks the chain for something a page shows. `no` only when the chain itself says so: the contract reverts
 * (NoSuchProposal past the last id), or there is no contract at that address. `said` is its answer, and when
 * it came. A slow or failing RPC gives neither: the page renders and the browser keeps trying, so nothing
 * ever waits longer than two seconds here.
 */
export async function asked<T>(read: Promise<T>): Promise<{ no: boolean; said?: { raw: T; at: number } }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<{ no: boolean }>((resolve) => {
    timer = setTimeout(() => resolve({ no: false }), CHAIN_TIMEOUT_MS);
  });
  const answer = read.then(
    (raw) => ({ no: false, said: { raw, at: Date.now() } }),
    (e) => ({ no: e instanceof BaseError && !!e.walk((x) => x instanceof ContractFunctionRevertedError || x instanceof ContractFunctionZeroDataError) }),
  );
  const out = await Promise.race([answer, late]);
  clearTimeout(timer);
  return out;
}
