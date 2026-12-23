// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ISafe, SafeV141} from "./ISafe.sol";

/// @title  Simp Cult treasury agent
/// @notice Sits on the treasury (an official Safe v1.4.1) and looks at every
///         transaction before and after it runs. It adds the one rule a plain
///         "2 of 3" Safe does not have: the main wallet must always be one of
///         the signers. It also closes the ways around the signatures: modules,
///         delegatecalls, gas refunds, and a swapped fallback handler.
/// @dev    It has no owner, no admin and holds nothing. Only the treasury itself
///         can change its one setting, which takes the main wallet's signature.
contract SimpTreasuryGuard {
    /// @notice The Safe this agent protects. It answers to no other caller.
    address public immutable treasury;
    /// @notice The contract that created the treasury, this agent and the DAO together.
    address public immutable launcher;
    /// @notice The wallet whose signature is needed on every treasury transaction.
    address public mainWallet;

    bool private transient _running;
    bool private transient _everyoneSigned;

    event MainWalletChanged(address indexed previous, address indexed current);

    error OnlyTreasury();
    error BadMainWallet();
    error MainWalletMustSign();
    error DelegateCallNotAllowed();
    error GasFieldsMustBeZero();
    error NestedTransaction();
    error TransactionFailed();
    error AgentRemovalNeedsEverySigner();
    error NeedsTwoSignatures();
    error MainWalletMustStaySigner();
    error ModulesNotAllowed();
    error HandlerMustNotChange();

    address private immutable _handler;

    constructor(address treasury_, address mainWallet_, address handler_) {
        treasury = treasury_;
        launcher = msg.sender;
        _handler = handler_;
        _setMainWallet(mainWallet_);
    }

    /// @notice The only fallback handler the treasury may use while this agent is on.
    function handler() external view returns (address) {
        return _handler;
    }

    /// @notice Name a different main wallet. The treasury must make this call, so
    ///         the current main wallet has to sign it. Do it in one batch with the
    ///         Safe's own `swapOwner`: the check afterwards fails otherwise.
    function setMainWallet(address newMainWallet) external {
        if (msg.sender != treasury) revert OnlyTreasury();
        _setMainWallet(newMainWallet);
    }

    function _setMainWallet(address newMainWallet) private {
        if (newMainWallet == address(0) || newMainWallet == treasury || newMainWallet == address(this)) {
            revert BadMainWallet();
        }
        emit MainWalletChanged(mainWallet, newMainWallet);
        mainWallet = newMainWallet;
    }

    /// @dev Called by the Safe after it has checked the signatures and raised its
    ///      nonce, and before it runs the transaction.
    function checkTransaction(
        address to,
        uint256 value,
        bytes memory data,
        uint8 operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address payable refundReceiver,
        bytes memory signatures,
        address /* msgSender */
    ) external {
        if (msg.sender != treasury) revert OnlyTreasury();
        if (_running) revert NestedTransaction();
        // A refund would pay the sender out of the treasury, and a non-zero
        // safeTxGas lets a failed transaction count as done.
        if (safeTxGas != 0 || baseGas != 0 || gasPrice != 0 || gasToken != address(0) || refundReceiver != address(0)) {
            revert GasFieldsMustBeZero();
        }
        if (operation != 0 && to != SafeV141.MULTISEND_CALL_ONLY) revert DelegateCallNotAllowed();

        bytes32 txHash = ISafe(msg.sender)
            .getTransactionHash(
                to, value, data, operation, 0, 0, 0, address(0), address(0), ISafe(msg.sender).nonce() - 1
            );
        _requireMainWallet(txHash, signatures);
        _running = true;
    }

    /// @dev Called by the Safe after the transaction has run.
    function checkAfterExecution(bytes32, bool success) external {
        if (msg.sender != treasury) revert OnlyTreasury();
        if (!success) revert TransactionFailed();
        bool everyoneSigned = _everyoneSigned;
        _running = false;
        _everyoneSigned = false;

        ISafe safe = ISafe(msg.sender);
        if (_addressAt(safe, SafeV141.GUARD_SLOT) != address(this)) {
            // The way out if this contract ever turns out to have a fault.
            if (!everyoneSigned) revert AgentRemovalNeedsEverySigner();
            return;
        }
        if (safe.getThreshold() < 2) revert NeedsTwoSignatures();
        if (!safe.isOwner(mainWallet)) revert MainWalletMustStaySigner();
        if (_addressAt(safe, SafeV141.HANDLER_SLOT) != _handler) revert HandlerMustNotChange();
        (address[] memory modules,) = safe.getModulesPaginated(address(1), 1);
        if (modules.length != 0) revert ModulesNotAllowed();
    }

    /// @dev The Safe has already checked that the first `threshold` signatures are
    ///      valid, belong to signers and are all different. It never looks at any
    ///      after those, so neither may we: a forged one could be glued on the end.
    function _requireMainWallet(bytes32 txHash, bytes memory signatures) private {
        uint256 threshold = ISafe(msg.sender).getThreshold();
        address main = mainWallet;
        bool found;
        for (uint256 i; i < threshold; ++i) {
            bytes32 r;
            bytes32 s;
            uint8 v;
            assembly ("memory-safe") {
                let at := add(add(signatures, 0x20), mul(i, 0x41))
                r := mload(at)
                s := mload(add(at, 0x20))
                v := byte(0, mload(add(at, 0x40)))
            }
            address signer;
            if (v == 0) {
                continue; // a contract's word for it (ERC-1271) never counts as the main wallet
            } else if (v == 1) {
                signer = address(uint160(uint256(r))); // sent by this signer, or approved by them on-chain
            } else if (v > 30) {
                signer = ecrecover(keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", txHash)), v - 4, r, s);
            } else {
                signer = ecrecover(txHash, v, r, s);
            }
            if (signer == main) {
                found = true;
                break;
            }
        }
        if (!found) revert MainWalletMustSign();
        _everyoneSigned = ISafe(msg.sender).getOwners().length == threshold;
    }

    function _addressAt(ISafe safe, uint256 slot) private view returns (address) {
        return abi.decode(safe.getStorageAt(slot, 1), (address));
    }

    /// @dev Safe asks for this before it accepts a guard.
    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0xe6d7a83a || id == 0x01ffc9a7;
    }
}
