// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {SimpDAO, ISimpCultNft} from "./SimpDAO.sol";

/// @title  Simp Cult Polls
/// @notice Votes with your own answers, for Simp Cult NFT holders. One wallet, one vote.
///         The answer with the most votes wins, once at least 11 votes are in. A tie
///         decides nothing.
/// @dev    Sits next to SimpDAO, which only knows For and Against, and follows the same
///         rules about who can open a vote and who can take part. There is no owner and no
///         admin, the rules cannot be changed, and this contract never holds or moves money.
contract SimpPolls {
    enum State {
        Active,
        Decided,
        NoResult, // too few votes, or a tie
        Canceled
    }

    /// @dev A poll as it is read. `winner` only means something once the state is Decided.
    struct Poll {
        address proposer;
        uint64 start;
        uint64 end;
        State state;
        uint256 total;
        uint256 winner;
        uint32[] counts;
        string title;
        string description;
        string[] options;
    }

    struct Stored {
        address proposer;
        uint64 start;
        bool canceled;
        address text;
        uint32[] counts;
    }

    uint256 public constant QUORUM = 11;
    uint256 public constant VOTING_PERIOD = 3 days;
    uint256 public constant PROPOSAL_COOLDOWN = 1 days;
    uint256 public constant MAX_TITLE = 120;
    uint256 public constant MAX_DESCRIPTION = 4000;
    uint256 public constant MAX_OPTIONS = 100;
    uint256 public constant MAX_OPTION = 100;

    ISimpCultNft public immutable nft;
    address public immutable treasury;

    uint256 public pollCount;
    mapping(uint256 => Stored) private _polls;
    /// @dev Every vote as voter | (answer << 160), so the list can be read without logs.
    mapping(uint256 => uint256[]) private _votes;
    /// @notice 0 = has not voted, otherwise the number of the answer plus one.
    mapping(uint256 => mapping(address => uint8)) public voteOf;
    mapping(address => uint256) public walletCanProposeAt;
    mapping(uint256 => uint256) public tokenCanProposeAt;

    event PollOpened(uint256 indexed id, address indexed proposer, uint256 tokenId, string title);
    event VoteCast(uint256 indexed id, address indexed voter, uint256 option, uint256 tokenId);
    event PollCanceled(uint256 indexed id);

    error NoSuchProposal();
    error NotAHolder();
    error HeldTooLate();
    error TreasuryCannotVote();
    error OnlyProposer();
    error TooSoon(uint256 availableAt);
    error BadText();
    error BadOptions();
    error NoSuchOption();
    error VotingClosed();
    error AlreadyVoted();
    error VotingStarted();

    /// @param dao the live DAO, which says which NFT votes and which wallet is the treasury
    constructor(SimpDAO dao) {
        nft = dao.nft();
        treasury = dao.treasury();
    }

    // ------------------------------------------------------------------ write

    /// @param tokenId a Simp Cult NFT the caller holds
    /// @param options the answers to choose from, at least two
    function open(uint256 tokenId, string calldata title, string calldata description, string[] calldata options)
        external
        returns (uint256 id)
    {
        _requireHolder(tokenId);
        uint256 availableAt = walletCanProposeAt[msg.sender];
        if (tokenCanProposeAt[tokenId] > availableAt) availableAt = tokenCanProposeAt[tokenId];
        if (block.timestamp < availableAt) revert TooSoon(availableAt);
        if (bytes(title).length == 0 || bytes(title).length > MAX_TITLE || bytes(description).length > MAX_DESCRIPTION) revert BadText();
        if (options.length < 2 || options.length > MAX_OPTIONS) revert BadOptions();
        for (uint256 i; i < options.length; ++i) {
            if (bytes(options[i]).length == 0 || bytes(options[i]).length > MAX_OPTION) revert BadOptions();
        }

        walletCanProposeAt[msg.sender] = block.timestamp + PROPOSAL_COOLDOWN;
        tokenCanProposeAt[tokenId] = block.timestamp + PROPOSAL_COOLDOWN;

        id = ++pollCount;
        Stored storage p = _polls[id];
        p.proposer = msg.sender;
        p.start = uint64(block.timestamp);
        p.text = address(new PollText(abi.encode(title, description, options)));
        p.counts = new uint32[](options.length);
        emit PollOpened(id, msg.sender, tokenId, title);
    }

    /// @notice Vote once, for good. The NFT must have been in the caller's wallet since
    ///         before the poll opened, so that passing one NFT between wallets does not
    ///         make new votes.
    /// @param option the number of the answer, counting from 0
    function vote(uint256 id, uint256 option, uint256 tokenId) external {
        Stored storage p = _existing(id);
        if (p.canceled || block.timestamp >= _end(p)) revert VotingClosed();
        if (option >= p.counts.length) revert NoSuchOption();
        if (voteOf[id][msg.sender] != 0) revert AlreadyVoted();
        if (_requireHolder(tokenId) >= p.start) revert HeldTooLate();

        voteOf[id][msg.sender] = uint8(option + 1);
        _votes[id].push(uint256(uint160(msg.sender)) | (option << 160));
        ++p.counts[option];
        emit VoteCast(id, msg.sender, option, tokenId);
    }

    /// @notice The wallet that opened a poll can take it back while nobody has voted on it.
    function cancel(uint256 id) external {
        Stored storage p = _existing(id);
        if (msg.sender != p.proposer) revert OnlyProposer();
        if (p.canceled || block.timestamp >= _end(p)) revert VotingClosed();
        if (_votes[id].length != 0) revert VotingStarted();
        p.canceled = true;
        emit PollCanceled(id);
    }

    // ------------------------------------------------------------------- read

    function getPoll(uint256 id) public view returns (Poll memory poll) {
        Stored storage p = _existing(id);
        poll.proposer = p.proposer;
        poll.start = p.start;
        poll.end = uint64(_end(p));
        poll.counts = p.counts;
        poll.total = _votes[id].length;
        (poll.title, poll.description, poll.options) = abi.decode(p.text.code, (string, string, string[]));

        uint256 most;
        bool tie;
        for (uint256 i; i < poll.counts.length; ++i) {
            uint256 n = poll.counts[i];
            if (n > most) (most, poll.winner, tie) = (n, i, false);
            else if (n == most) tie = true;
        }
        if (p.canceled) poll.state = State.Canceled;
        else if (block.timestamp < poll.end) poll.state = State.Active;
        else poll.state = poll.total < QUORUM || tie ? State.NoResult : State.Decided;
    }

    /// @notice Up to `count` polls, newest first, starting at number `from`.
    function getPolls(uint256 from, uint256 count) external view returns (Poll[] memory list) {
        if (from > pollCount) from = pollCount;
        if (count > from) count = from;
        list = new Poll[](count);
        for (uint256 i; i < count; ++i) {
            list[i] = getPoll(from - i);
        }
    }

    /// @notice Who voted what, in the order the votes came in.
    function getVotes(uint256 id, uint256 offset, uint256 count)
        external
        view
        returns (address[] memory voters, uint8[] memory options)
    {
        uint256[] storage all = _votes[id];
        uint256 left = offset < all.length ? all.length - offset : 0;
        if (count > left) count = left;
        voters = new address[](count);
        options = new uint8[](count);
        for (uint256 i; i < count; ++i) {
            uint256 packed = all[offset + i];
            voters[i] = address(uint160(packed));
            options[i] = uint8(packed >> 160);
        }
    }

    // --------------------------------------------------------------- internal

    function _existing(uint256 id) private view returns (Stored storage p) {
        p = _polls[id];
        if (p.start == 0) revert NoSuchProposal();
    }

    function _end(Stored storage p) private view returns (uint256) {
        return p.start + VOTING_PERIOD;
    }

    /// @return since when the caller received the NFT
    function _requireHolder(uint256 tokenId) private view returns (uint256 since) {
        if (msg.sender == treasury) revert TreasuryCannotVote();
        ISimpCultNft.TokenOwnership memory held = nft.explicitOwnershipOf(tokenId);
        if (held.addr != msg.sender || held.burned) revert NotAHolder();
        return held.startTimestamp;
    }
}

/// @dev Keeps a poll's words as the code of a tiny contract, which costs far less to write
///      and to read than storage. ABI-encoded words start with a zero byte, which is the
///      instruction to stop, so calling it does nothing.
contract PollText {
    constructor(bytes memory words) {
        assembly ("memory-safe") {
            return(add(words, 32), mload(words))
        }
    }
}
