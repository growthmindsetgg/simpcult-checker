import { parseAbi } from "viem";

/** Safe v1.4.1, the parts this site uses (contracts/src/treasury/ISafe.sol) */
export const safeAbi = parseAbi([
  "function nonce() view returns (uint256)",
  "function getThreshold() view returns (uint256)",
  "function getOwners() view returns (address[])",
  "function getStorageAt(uint256 offset, uint256 length) view returns (bytes)",
  "function getModulesPaginated(address start, uint256 pageSize) view returns (address[] page, address next)",
  "function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) payable returns (bool)",
  "function swapOwner(address prevOwner, address oldOwner, address newOwner)",
  "function addOwnerWithThreshold(address owner, uint256 threshold)",
  "function removeOwner(address prevOwner, address owner, uint256 threshold)",
  "error GuardError()",
]);

export const guardAbi = parseAbi([
  "function treasury() view returns (address)",
  "function launcher() view returns (address)",
  "function mainWallet() view returns (address)",
  "function removed() view returns (bool)",
  "function hasSigned(address signer) view returns (bool)",
  "function setMainWallet(address newMainWallet)",
  "error OnlyTreasury()",
  "error BadMainWallet()",
  "error BadSignature()",
  "error MainWalletMustSign()",
  "error DelegateCallNotAllowed()",
  "error CallNotAllowed()",
  "error BadBatch()",
  "error GasFieldsMustBeZero()",
  "error NestedTransaction()",
  "error TransactionFailed()",
  "error AgentMustStay()",
  "error NeedsTwoSignatures()",
  "error BothSignersMustStay()",
  "error ModulesNotAllowed()",
  "error HandlerMustNotChange()",
]);

export const launcherAbi = parseAbi([
  "function mainWallet() view returns (address)",
  "function secondKey() view returns (address)",
  "function backupKey() view returns (address)",
  "function nft() view returns (address)",
  "function keep() view returns (uint256)",
  "function salt() view returns (bytes32)",
  "function treasury() view returns (address)",
  "function guard() view returns (address)",
  "function handler() view returns (address)",
  "function dao() view returns (address)",
  "function mover() view returns (address)",
]);

export const moverAbi = parseAbi([
  "function moveToTreasury(uint256[] ids, uint256 expectedLeft)",
  "error OnlyMainWallet()",
  "error TreasuryNotTestedYet()",
  "error TreasuryHasNoAgent()",
  "error NothingToMove()",
  "error MustKeepMore()",
  "error WrongNumberLeft(uint256 left)",
]);

export const multiSendAbi = parseAbi(["function multiSend(bytes transactions) payable"]);

/** the Simp Cult NFT contract: ERC-721A with an owner */
export const nftAbi = parseAbi([
  "function owner() view returns (address)",
  "function balanceOf(address owner) view returns (uint256)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function explicitOwnershipOf(uint256 tokenId) view returns ((address addr, uint64 startTimestamp, bool burned, uint24 extraData))",
  "function isApprovedForAll(address owner, address operator) view returns (bool)",
  "function setApprovalForAll(address operator, bool approved)",
  "function transferOwnership(address newOwner)",
  "function setBaseURI(string baseURI)",
  "function safeTransferFrom(address from, address to, uint256 tokenId)",
]);

export const tokenAbi = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function name() view returns (string)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function supportsInterface(bytes4 id) view returns (bool)",
]);
