// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ISafe, ISafeSettings, SafeV141} from "./ISafe.sol";

/// @title  Simp Cult treasury agent
/// @notice Sits on the treasury (an official Safe v1.4.1) and looks at every
///         transaction before and after it runs. It adds the one rule a plain
///         "2 of 3" Safe does not have: the main wallet must always be one of
///         the signers. It also closes the ways around the signatures: modules,
///         delegatecalls, gas refunds, a swapped fallback handler, and wallets
///         whose code "signs" for them.
/// @dev    It has no owner, no admin and holds nothing. Only the treasury itself
///         can change its one setting, which takes the main wallet's signature.
contract SimpTreasuryGuard {
    /// @notice The Safe this agent protects. It answers to no other caller.
    address public immutable treasury;
    /// @notice The contract that created the treasury, this agent and the DAO together.
    address public immutable launcher;
    /// @notice The only fallback handler the treasury may use.
    address public immutable handler;
    /// @notice The wallet whose signature is needed on every treasury transaction.
    address public mainWallet;
    /// @notice True once every signer agreed to take the agent off. That is final:
    ///         putting it back on the treasury does nothing, so nobody can be made
    ///         to believe in a protection that was off for a while.
    bool public removed;
    /// @notice Wallets that have signed a treasury transaction, so are known to work.
    mapping(address => bool) public hasSigned;

    bool private transient _running;
    bool private transient _removing;
    /// @dev Who signed the running transaction: the main wallet of that moment and the other one.
    address private transient _mainSigner;
    address private transient _coSigner;

    /// @dev The one call that takes the agent off.
    bytes32 private constant REMOVE_AGENT = keccak256(abi.encodeWithSignature("setGuard(address)", address(0)));

    event MainWalletChanged(address indexed previous, address indexed current);
    event AgentRemoved();

    error OnlyTreasury();
    error BadMainWallet();
    error BadSignature();
    error MainWalletMustSign();
    error DelegateCallNotAllowed();
    error CallNotAllowed();
    error BadBatch();
    error GasFieldsMustBeZero();
    error NestedTransaction();
    error TransactionFailed();
    error AgentMustStay();
    error NeedsTwoSignatures();
    error BothSignersMustStay();
    error ModulesNotAllowed();
    error HandlerMustNotChange();

    modifier onlyTreasury() {
        if (msg.sender != treasury) revert OnlyTreasury();
        _;
    }

    constructor(address treasury_, address mainWallet_, address handler_) {
        treasury = treasury_;
        launcher = msg.sender;
        handler = handler_;
        mainWallet = mainWallet_;
        emit MainWalletChanged(address(0), mainWallet_);
    }

    /// @notice Hand the main wallet's place to another signer. It must be the one
    ///         that signed this very transaction next to the current main wallet,
    ///         so the place can never go to an address that is unable to sign.
    function setMainWallet(address newMainWallet) external onlyTreasury {
        if (newMainWallet == address(0) || newMainWallet != _coSigner) revert BadMainWallet();
        emit MainWalletChanged(mainWallet, newMainWallet);
        mainWallet = newMainWallet;
    }

    // ------------------------------------------------------------------ before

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
    ) external onlyTreasury {
        if (removed) return;
        if (_running) revert NestedTransaction();
        // A refund would pay the sender out of the treasury, and a non-zero
        // safeTxGas lets a failed transaction count as done.
        if (safeTxGas != 0 || baseGas != 0 || gasPrice != 0 || gasToken != address(0) || refundReceiver != address(0)) {
            revert GasFieldsMustBeZero();
        }

        ISafe safe = ISafe(msg.sender);
        uint256 needed = safe.getThreshold();
        if (operation != 0) {
            if (to != SafeV141.MULTISEND_CALL_ONLY || value != 0) revert DelegateCallNotAllowed();
            _checkBatch(data);
        } else if (to == treasury && keccak256(data) == REMOVE_AGENT) {
            _removing = true;
            needed = safe.getOwners().length;
        } else {
            _checkCall(to, data.length, bytes4(data));
        }

        bytes32 txHash =
            safe.getTransactionHash(to, value, data, operation, 0, 0, 0, address(0), address(0), safe.nonce() - 1);
        _checkSignatures(safe, txHash, signatures, needed);
        _running = true;
    }

    /// @dev What a transaction may ask of the treasury itself and of this agent.
    ///      Everything else about them is fixed: no modules, no other handler, no
    ///      calls to the two hooks here pretending to be the Safe.
    function _checkCall(address to, uint256 size, bytes4 selector) private view {
        if (to == treasury && size != 0) {
            if (
                selector != ISafeSettings.swapOwner.selector && selector != ISafeSettings.addOwnerWithThreshold.selector
                    && selector != ISafeSettings.removeOwner.selector
            ) revert CallNotAllowed();
        } else if (to == address(this) && selector != this.setMainWallet.selector) {
            revert CallNotAllowed();
        }
    }

    /// @dev Reads a batch the way MultiSendCallOnly will, and refuses any that is
    ///      not laid out in the one normal way, so the two can never disagree about
    ///      what is in it. `multiSend(bytes)`: 4 bytes selector, 32 bytes offset, 32
    ///      bytes length, then per call: operation (1), to (20), value (32), size
    ///      (32) and the call data.
    function _checkBatch(bytes memory data) private view {
        uint256 offset;
        uint256 length;
        assembly ("memory-safe") {
            offset := mload(add(data, 0x24))
            length := mload(add(data, 0x44))
        }
        if (
            data.length < 68 || bytes4(data) != 0x8d80ff0a || offset != 32 || length > data.length
                || data.length != 68 + (length + 31) / 32 * 32
        ) revert BadBatch();

        uint256 at = 68;
        uint256 end = 68 + length;
        while (at < end) {
            if (end - at < 85) revert BadBatch();
            bytes32 head;
            uint256 size;
            bytes32 start;
            assembly ("memory-safe") {
                let call_ := add(add(data, 0x20), at)
                head := mload(call_)
                size := mload(add(call_, 0x35))
                start := mload(add(call_, 0x55))
            }
            if (bytes1(head) != 0 || size > end - at - 85) revert BadBatch();
            _checkCall(address(bytes20(head << 8)), size, bytes4(start));
            at += 85 + size;
        }
    }

    /// @dev The first `needed` signatures must be real key signatures of different
    ///      signers, over exactly this transaction, with the main wallet among them.
    ///      The Safe would also take "sent by this signer", "approved on-chain" and
    ///      "ask this contract". Those can be the word of a wallet's code instead of
    ///      its key (EIP-7702), so they do not count here. Neither do signatures over
    ///      a bare hash, which a wallet cannot show in a readable way.
    ///      The Safe never looks past the ones it needs and neither do we: anything
    ///      could be glued on the end.
    function _checkSignatures(ISafe safe, bytes32 txHash, bytes memory signatures, uint256 needed) private {
        if (signatures.length < needed * 65) revert BadSignature();
        address main = mainWallet;
        address last;
        bool found;
        for (uint256 i; i < needed; ++i) {
            bytes32 r;
            bytes32 s;
            uint8 v;
            assembly ("memory-safe") {
                let at := add(add(signatures, 0x20), mul(i, 0x41))
                r := mload(at)
                s := mload(add(at, 0x20))
                v := byte(0, mload(add(at, 0x40)))
            }
            address signer = ecrecover(txHash, v, r, s); // zero unless v is 27 or 28
            if (signer <= last || !safe.isOwner(signer)) revert BadSignature();
            last = signer;
            if (signer == main) found = true;
            else _coSigner = signer;
            if (!hasSigned[signer]) hasSigned[signer] = true;
        }
        if (!found) revert MainWalletMustSign();
        _mainSigner = main;
    }

    // ------------------------------------------------------------------- after

    /// @dev Called by the Safe after the transaction has run.
    function checkAfterExecution(bytes32, bool success) external onlyTreasury {
        if (removed) return;
        if (!success) revert TransactionFailed();
        bool removing = _removing;
        address mainSigner = _mainSigner;
        address coSigner = _coSigner;
        _running = false;
        _removing = false;
        _mainSigner = address(0);
        _coSigner = address(0);

        ISafe safe = ISafe(msg.sender);
        if (_addressAt(safe, SafeV141.GUARD_SLOT) != address(this)) {
            if (!removing) revert AgentMustStay();
            removed = true;
            emit AgentRemoved();
            return;
        }
        if (safe.getThreshold() != 2) revert NeedsTwoSignatures();
        // The two that just signed are the only keys known to work right now. While
        // both stay, a wrong address can never lock the treasury. The main wallet
        // is always one of them, see setMainWallet.
        if (!safe.isOwner(mainSigner) || !safe.isOwner(coSigner)) revert BothSignersMustStay();
        // The two below cannot happen with the calls let through above. They are
        // checked again because everything depends on them.
        if (_addressAt(safe, SafeV141.HANDLER_SLOT) != handler) revert HandlerMustNotChange();
        (address[] memory modules,) = safe.getModulesPaginated(address(1), 1);
        if (modules.length != 0) revert ModulesNotAllowed();
    }

    function _addressAt(ISafe safe, uint256 slot) private view returns (address) {
        return abi.decode(safe.getStorageAt(slot, 1), (address));
    }

    /// @dev Safe asks for this before it accepts a guard.
    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0xe6d7a83a || id == 0x01ffc9a7;
    }
}
