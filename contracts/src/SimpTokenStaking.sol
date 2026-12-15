// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Minimal ERC-20 surface used by the staking contract.
interface IERC20Staking {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title SimpTokenStaking — custody-only ERC-20 staking for the Simp Cult (Monad)
/// @notice One deployment per token (one for MONCOCK, one for MOLANDAK).
///         Holders lock tokens so the website can credit game points
///         off-chain. The chain only holds the tokens and records how much each
///         address has staked and since when it has held at least one entry.
///
///         Guarantees:
///           - Immutable: no owner, no admin, no pause, no proxy, no upgrade,
///             no rescue function. Nobody but the staker can withdraw a stake.
///           - `unstake` works at any time, for any amount up to the stake,
///             with no lock and no fee.
///           - Stakes are credited by the balance actually received (balance
///             delta), so fee-on-transfer tokens cannot inflate a stake.
///           - Tokens sent directly with `transfer` are never credited to anyone.
///
///         `entries(a) = stakedOf(a) / entryAmount` (can exceed 1).
///         `entrySeconds(a)` accrues whole entries × seconds held, updated on
///         every stake change, so a top-up only counts from the moment it
///         lands: borrowing tokens for one block earns one block. Points
///         should be computed from entrySeconds deltas, not entries × since.
///         `since(a)` is the timestamp at which `a`'s stake last went from below
///         `entryAmount` to at or above it. It stays put while the stake remains
///         at or above `entryAmount` and resets to 0 when it drops below.
///
///         Not supported: rebasing / elastic-supply tokens, and tokens that take
///         an extra fee from the sender on outgoing transfers (they could leave
///         the contract short for the last unstaker).
///
///         Self-contained: no external imports.
contract SimpTokenStaking {
    // ───────────────────────────── errors ─────────────────────────────
    error ZeroAddress();
    error NotAContract();
    error ZeroEntryAmount();
    error ZeroAmount();
    error NothingReceived();
    error InsufficientStake();
    error TransferFailed();
    error Reentrancy();

    // ───────────────────────────── events ─────────────────────────────
    /// @param requested amount passed to `stake`
    /// @param received amount actually credited (balance delta)
    event Staked(address indexed staker, uint256 requested, uint256 received, uint256 newStake, uint256 since, uint256 timestamp);
    event Unstaked(address indexed staker, uint256 amount, uint256 newStake, uint256 since, uint256 timestamp);

    // ───────────────────────────── storage ────────────────────────────
    IERC20Staking public immutable token;
    /// @notice Stake needed for one entry (1,000,000 × 10^decimals, set at deploy).
    uint256 public immutable entryAmount;

    mapping(address => uint256) public stakedOf;
    mapping(address => uint256) public since;
    /// @dev entry-seconds accrued up to `_lastUpdate[a]`
    mapping(address => uint256) private _entrySeconds;
    mapping(address => uint256) private _lastUpdate;
    uint256 public totalStaked;

    uint256 private _lock = 1; // 1 = unlocked, 2 = locked

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    // ───────────────────────────── constructor ────────────────────────
    constructor(address token_, uint256 entryAmount_) {
        if (token_ == address(0)) revert ZeroAddress();
        if (token_.code.length == 0) revert NotAContract();
        if (entryAmount_ == 0) revert ZeroEntryAmount();
        token = IERC20Staking(token_);
        entryAmount = entryAmount_;
    }

    // ───────────────────────────── staking ────────────────────────────
    /// @notice Add `amount` to the caller's stake. Requires prior `approve`.
    function stake(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();

        uint256 before = token.balanceOf(address(this));
        _safeCall(abi.encodeCall(IERC20Staking.transferFrom, (msg.sender, address(this), amount)));
        uint256 received = token.balanceOf(address(this)) - before;
        if (received == 0) revert NothingReceived();

        _accrue(msg.sender);
        uint256 prev = stakedOf[msg.sender];
        uint256 next = prev + received;
        stakedOf[msg.sender] = next;
        totalStaked += received;
        if (prev < entryAmount && next >= entryAmount) since[msg.sender] = block.timestamp;

        emit Staked(msg.sender, amount, received, next, since[msg.sender], block.timestamp);
    }

    /// @notice Withdraw `amount` of the caller's stake. Any time, any amount.
    function unstake(uint256 amount) external nonReentrant {
        _unstake(amount, msg.sender);
    }

    /// @notice Withdraw to `recipient` (e.g. if the token ever blocks transfers
    ///         to the staker's own address). Staker only, any time.
    function unstakeTo(uint256 amount, address recipient) external nonReentrant {
        if (recipient == address(0)) revert ZeroAddress();
        _unstake(amount, recipient);
    }

    function _unstake(uint256 amount, address recipient) private {
        if (amount == 0) revert ZeroAmount();
        _accrue(msg.sender);
        uint256 prev = stakedOf[msg.sender];
        if (amount > prev) revert InsufficientStake();

        // effects
        uint256 next = prev - amount;
        stakedOf[msg.sender] = next;
        totalStaked -= amount;
        if (next < entryAmount) since[msg.sender] = 0;
        emit Unstaked(msg.sender, amount, next, since[msg.sender], block.timestamp);

        // interaction. No balance-delta check here on purpose: with an odd token
        // (rebasing, reflection) such a check could make unstake revert forever,
        // and "unstake any time" matters more than policing broken tokens.
        _safeCall(abi.encodeCall(IERC20Staking.transfer, (recipient, amount)));
    }

    // ───────────────────────────── views ──────────────────────────────
    /// @notice Whole entries × seconds held, up to now.
    function entrySeconds(address account) external view returns (uint256) {
        uint256 last = _lastUpdate[account];
        uint256 live = last == 0 ? 0 : (stakedOf[account] / entryAmount) * (block.timestamp - last);
        return _entrySeconds[account] + live;
    }

    /// @notice Whole entries held: stakedOf / entryAmount.
    function entries(address account) external view returns (uint256) {
        return stakedOf[account] / entryAmount;
    }

    // ───────────────────────────── internal ───────────────────────────
    function _accrue(address a) private {
        uint256 last = _lastUpdate[a];
        if (last != 0) _entrySeconds[a] += (stakedOf[a] / entryAmount) * (block.timestamp - last);
        _lastUpdate[a] = block.timestamp;
    }

    /// @dev SafeERC20-style call: succeeds on empty return data (tokens that
    ///      return nothing) or an ABI-encoded `true`; reverts otherwise.
    ///      `token` is checked to have code in the constructor.
    function _safeCall(bytes memory data) private {
        (bool ok, bytes memory ret) = address(token).call(data);
        if (!ok || (ret.length != 0 && (ret.length < 32 || abi.decode(ret, (uint256)) != 1))) {
            revert TransferFailed();
        }
    }
}
