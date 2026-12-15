// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Minimal ERC-721 surface used by the staking contract.
interface IERC721Staking {
    function ownerOf(uint256 tokenId) external view returns (address);
    function safeTransferFrom(address from, address to, uint256 tokenId) external;
}

/// @title SimpNftStaking — custody-only NFT staking for the Simp Cult (Monad)
/// @notice Holders lock ERC-721 tokens from a fixed set of collections so the
///         website can credit game points off-chain. The chain only holds the
///         NFTs and records who staked what, when, and for which game (0, 1, 2).
///         Points are computed off-chain from the events and views below.
///
///         Guarantees:
///           - Immutable: no owner, no admin, no pause, no proxy, no upgrade.
///             The collection list is fixed at deployment.
///           - Only the recorded staker can move a staked token out (`unstake`
///             or `unstakeTo`), at any time, with no lock and no fee.
///           - Unsolicited `safeTransferFrom` deposits are rejected: the
///             `onERC721Received` hook only accepts tokens pulled by this
///             contract's own `stake` call. A plain `transferFrom` straight to
///             this address cannot be detected or refused by any contract; such a
///             token is never credited to anyone and is stuck forever (there is no
///             admin to rescue it, by design).
///
///         Self-contained: no external imports.
contract SimpNftStaking {
    // ───────────────────────────── errors ─────────────────────────────
    error NoCollections();
    error ZeroAddress();
    error NotAContract();
    error DuplicateCollection();
    error CollectionNotAllowed();
    error EmptyBatch();
    error BadGame();
    error AlreadyStaked();
    error NotStaker();
    error NotTokenOwner();
    error TransferFailed();
    error UnsolicitedTransfer();
    error Reentrancy();

    // ───────────────────────────── events ─────────────────────────────
    event Staked(
        address indexed staker, address indexed collection, uint256 indexed tokenId, uint8 game, uint256 timestamp
    );
    event Unstaked(
        address indexed staker,
        address indexed collection,
        uint256 indexed tokenId,
        address recipient,
        uint256 stakedAt,
        uint256 timestamp
    );
    event GameSet(
        address indexed staker, address indexed collection, uint256 indexed tokenId, uint8 game, uint256 timestamp
    );

    // ───────────────────────────── storage ────────────────────────────
    /// @dev Packs into one slot: 20 + 8 + 1 bytes.
    struct StakeInfo {
        address staker;
        uint64 since;
        uint8 game;
    }

    uint8 public constant MAX_GAME = 2;

    address[] private _collections;
    mapping(address => bool) public isAllowedCollection;

    mapping(address => mapping(uint256 => StakeInfo)) private _stakes;
    /// @notice Total NFTs currently staked by an address, across all collections.
    mapping(address => uint256) public stakedCount;
    /// @notice NFTs currently staked by an address in one collection.
    mapping(address => mapping(address => uint256)) public stakedCountIn; // collection => staker => count

    uint256 private _lock = 1; // 1 = unlocked, 2 = locked
    /// @dev Collection whose tokens `onERC721Received` will accept right now.
    ///      Only non-zero inside `stake`.
    address private _receivingFrom;

    // ───────────────────────────── modifiers ──────────────────────────
    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    // ───────────────────────────── constructor ────────────────────────
    constructor(address[] memory collections_) {
        uint256 n = collections_.length;
        if (n == 0) revert NoCollections();
        for (uint256 i; i < n; ++i) {
            address c = collections_[i];
            if (c == address(0)) revert ZeroAddress();
            if (c.code.length == 0) revert NotAContract();
            if (isAllowedCollection[c]) revert DuplicateCollection();
            isAllowedCollection[c] = true;
            _collections.push(c);
        }
    }

    // ───────────────────────────── staking ────────────────────────────
    /// @notice Stake `tokenIds` of `collection` for `game` (0, 1 or 2).
    /// @dev Caller must own every token and have approved this contract
    ///      (`approve` or `setApprovalForAll`). Tokens are pulled with
    ///      `safeTransferFrom(msg.sender, this, id)`.
    function stake(address collection, uint256[] calldata tokenIds, uint8 game) external nonReentrant {
        if (!isAllowedCollection[collection]) revert CollectionNotAllowed();
        if (game > MAX_GAME) revert BadGame();
        uint256 n = tokenIds.length;
        if (n == 0) revert EmptyBatch();

        // effects first (all records written before any external call)
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 nowTs = uint64(block.timestamp); // fits until year 584,942,417,355
        for (uint256 i; i < n; ++i) {
            uint256 id = tokenIds[i];
            StakeInfo storage s = _stakes[collection][id];
            if (s.staker != address(0)) revert AlreadyStaked();
            // don't rely on the collection to check this: only the owner can stake its token
            if (IERC721Staking(collection).ownerOf(id) != msg.sender) revert NotTokenOwner();
            s.staker = msg.sender;
            s.since = nowTs;
            s.game = game;
            emit Staked(msg.sender, collection, id, game, block.timestamp);
        }
        stakedCount[msg.sender] += n;
        stakedCountIn[collection][msg.sender] += n;

        // interactions: pull each token, then verify custody
        _receivingFrom = collection;
        for (uint256 i; i < n; ++i) {
            uint256 id = tokenIds[i];
            IERC721Staking(collection).safeTransferFrom(msg.sender, address(this), id);
            if (IERC721Staking(collection).ownerOf(id) != address(this)) revert TransferFailed();
        }
        _receivingFrom = address(0);
    }

    /// @notice Return staked tokens to the caller. Staker only, any time.
    function unstake(address collection, uint256[] calldata tokenIds) external nonReentrant {
        _unstake(collection, tokenIds, msg.sender);
    }

    /// @notice Return staked tokens to `recipient` (e.g. when the staker is a
    ///         contract that cannot receive ERC-721s). Staker only, any time.
    function unstakeTo(address collection, uint256[] calldata tokenIds, address recipient) external nonReentrant {
        if (recipient == address(0)) revert ZeroAddress();
        _unstake(collection, tokenIds, recipient);
    }

    /// @notice Change the game of staked tokens. Staker only. Restarts `since`,
    ///         so time staked always belongs to the game it was staked for.
    function setGame(address collection, uint256[] calldata tokenIds, uint8 game) external nonReentrant {
        if (game > MAX_GAME) revert BadGame();
        uint256 n = tokenIds.length;
        if (n == 0) revert EmptyBatch();
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 nowTs = uint64(block.timestamp);
        for (uint256 i; i < n; ++i) {
            uint256 id = tokenIds[i];
            StakeInfo storage s = _stakes[collection][id];
            if (s.staker != msg.sender) revert NotStaker();
            s.game = game;
            s.since = nowTs;
            emit GameSet(msg.sender, collection, id, game, block.timestamp);
        }
    }

    // ───────────────────────────── receiver hook ──────────────────────
    /// @dev Accepts a token only while this contract's own `stake` is pulling
    ///      it from an allowed collection. Every other `safeTransferFrom` to
    ///      this address reverts, so the sender keeps the token.
    function onERC721Received(address operator, address, uint256, bytes calldata) external view returns (bytes4) {
        if (operator != address(this) || msg.sender != _receivingFrom || msg.sender == address(0)) {
            revert UnsolicitedTransfer();
        }
        return this.onERC721Received.selector;
    }

    /// @dev ERC-165: advertises ERC-165 and ERC721TokenReceiver.
    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x01ffc9a7 || interfaceId == 0x150b7a02;
    }

    // ───────────────────────────── views ──────────────────────────────
    /// @notice (staker, since, game) for a token; staker == address(0) means not staked.
    function stakeOf(address collection, uint256 tokenId)
        external
        view
        returns (address staker, uint64 since, uint8 game)
    {
        StakeInfo memory s = _stakes[collection][tokenId];
        return (s.staker, s.since, s.game);
    }

    function collections() external view returns (address[] memory) {
        return _collections;
    }

    // ───────────────────────────── internal ───────────────────────────
    function _unstake(address collection, uint256[] calldata tokenIds, address recipient) private {
        uint256 n = tokenIds.length;
        if (n == 0) revert EmptyBatch();

        // effects: clear every record first
        for (uint256 i; i < n; ++i) {
            uint256 id = tokenIds[i];
            StakeInfo storage s = _stakes[collection][id];
            if (s.staker != msg.sender) revert NotStaker();
            uint256 stakedAt = s.since;
            delete _stakes[collection][id];
            emit Unstaked(msg.sender, collection, id, recipient, stakedAt, block.timestamp);
        }
        stakedCount[msg.sender] -= n;
        stakedCountIn[collection][msg.sender] -= n;

        // interactions
        for (uint256 i; i < n; ++i) {
            IERC721Staking(collection).safeTransferFrom(address(this), recipient, tokenIds[i]);
        }
    }
}
