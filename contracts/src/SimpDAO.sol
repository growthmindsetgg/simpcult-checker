// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface ISimpCultNft {
    struct TokenOwnership {
        address addr;
        uint64 startTimestamp; // when this owner received the token
        bool burned;
        uint24 extraData;
    }

    function explicitOwnershipOf(uint256 tokenId) external view returns (TokenOwnership memory);
}

/// @title  Simp Cult DAO
/// @notice Proposals and votes for Simp Cult NFT holders. One wallet, one vote.
///         A proposal passes with at least 11 votes, more than half of them For.
/// @dev    There is no owner and no admin, the rules cannot be changed, and this
///         contract never holds or moves money. A passed proposal is an instruction
///         to the treasury, which carries it out with its own two signatures.
contract SimpDAO {
    enum Kind {
        Decision, // words only
        SendMon, // `amount` MON from the treasury to `to`
        SendToken, // `amount` of the token `target` to `to`
        SendNft, // number `amount` of the collection `target` to `to`
        SetArtwork // change the Simp Cult NFT's metadata address to `uri`
    }

    enum State {
        Active,
        Passed,
        Defeated,
        Canceled,
        Executed,
        Expired // passed, but not carried out in time
    }

    struct Action {
        Kind kind;
        address target;
        address to;
        uint256 amount;
        string uri;
    }

    struct Proposal {
        address proposer;
        uint64 start;
        uint64 end;
        uint32 forVotes;
        uint32 againstVotes;
        uint64 executedAt;
        bool canceled;
        Action action;
        string title;
        string description;
    }

    uint256 public constant QUORUM = 11;
    uint256 public constant VOTING_PERIOD = 3 days;
    /// @notice How long after the vote the treasury can still carry it out.
    uint256 public constant EXECUTION_PERIOD = 30 days;
    uint256 public constant PROPOSAL_COOLDOWN = 1 days;
    uint256 public constant MAX_TITLE = 120;
    uint256 public constant MAX_DESCRIPTION = 4000;
    uint256 public constant MAX_URI = 200;

    ISimpCultNft public immutable nft;
    address public immutable treasury;

    uint256 public proposalCount;
    mapping(uint256 => Proposal) private _proposals;
    /// @dev Every vote as voter | (1 << 160 if For), so the list can be read without logs.
    mapping(uint256 => uint256[]) private _votes;
    /// @notice 0 = has not voted, 1 = Against, 2 = For.
    mapping(uint256 => mapping(address => uint8)) public voteOf;
    mapping(address => uint256) public walletCanProposeAt;
    mapping(uint256 => uint256) public tokenCanProposeAt;

    event ProposalCreated(uint256 indexed id, address indexed proposer, uint256 tokenId, Kind kind, string title);
    event VoteCast(uint256 indexed id, address indexed voter, bool support, uint256 tokenId);
    event ProposalCanceled(uint256 indexed id);
    event ProposalExecuted(uint256 indexed id);

    error NoSuchProposal();
    error NotAHolder();
    error HeldTooLate();
    error TreasuryCannotVote();
    error OnlyTreasury();
    error OnlyProposer();
    error TooSoon(uint256 availableAt);
    error BadText();
    error BadAction();
    error VotingClosed();
    error AlreadyVoted();
    error VotingStarted();
    error NotPassed();

    constructor(address nft_, address treasury_) {
        nft = ISimpCultNft(nft_);
        treasury = treasury_;
    }

    // ------------------------------------------------------------------ write

    /// @param tokenId a Simp Cult NFT the caller holds
    function propose(uint256 tokenId, string calldata title, string calldata description, Action calldata action)
        external
        returns (uint256 id)
    {
        _requireHolder(tokenId);
        uint256 availableAt = walletCanProposeAt[msg.sender];
        if (tokenCanProposeAt[tokenId] > availableAt) availableAt = tokenCanProposeAt[tokenId];
        if (block.timestamp < availableAt) revert TooSoon(availableAt);
        if (bytes(title).length == 0 || bytes(title).length > MAX_TITLE || bytes(description).length > MAX_DESCRIPTION) revert BadText();
        _checkAction(action);

        walletCanProposeAt[msg.sender] = block.timestamp + PROPOSAL_COOLDOWN;
        tokenCanProposeAt[tokenId] = block.timestamp + PROPOSAL_COOLDOWN;

        id = ++proposalCount;
        Proposal storage p = _proposals[id];
        p.proposer = msg.sender;
        p.start = uint64(block.timestamp);
        p.end = uint64(block.timestamp + VOTING_PERIOD);
        p.action = action;
        p.title = title;
        p.description = description;
        emit ProposalCreated(id, msg.sender, tokenId, action.kind, title);
    }

    /// @notice Vote once, for good. The NFT must have been in the caller's wallet
    ///         since before the proposal opened, so that passing one NFT between
    ///         wallets does not make new votes.
    function castVote(uint256 id, bool support, uint256 tokenId) external {
        Proposal storage p = _existing(id);
        if (p.canceled || block.timestamp >= p.end) revert VotingClosed();
        if (voteOf[id][msg.sender] != 0) revert AlreadyVoted();
        if (_requireHolder(tokenId) >= p.start) revert HeldTooLate();

        voteOf[id][msg.sender] = support ? 2 : 1;
        _votes[id].push(uint256(uint160(msg.sender)) | (support ? 1 << 160 : 0));
        if (support) ++p.forVotes;
        else ++p.againstVotes;
        emit VoteCast(id, msg.sender, support, tokenId);
    }

    /// @notice The proposer can take a proposal back while nobody has voted on it.
    function cancel(uint256 id) external {
        Proposal storage p = _existing(id);
        if (msg.sender != p.proposer) revert OnlyProposer();
        if (p.canceled || block.timestamp >= p.end) revert VotingClosed();
        if (_votes[id].length != 0) revert VotingStarted();
        p.canceled = true;
        emit ProposalCanceled(id);
    }

    /// @notice The treasury records that it carried out a passed proposal. It makes
    ///         this call in the same batch as the action itself.
    function markExecuted(uint256 id) external {
        if (msg.sender != treasury) revert OnlyTreasury();
        if (state(id) != State.Passed) revert NotPassed();
        _proposals[id].executedAt = uint64(block.timestamp);
        emit ProposalExecuted(id);
    }

    // ------------------------------------------------------------------- read

    function state(uint256 id) public view returns (State) {
        Proposal storage p = _existing(id);
        if (p.canceled) return State.Canceled;
        if (p.executedAt != 0) return State.Executed;
        if (block.timestamp < p.end) return State.Active;
        uint256 total = uint256(p.forVotes) + p.againstVotes;
        if (total < QUORUM || uint256(p.forVotes) * 2 <= total) return State.Defeated;
        return block.timestamp < p.end + EXECUTION_PERIOD ? State.Passed : State.Expired;
    }

    function getProposal(uint256 id) external view returns (Proposal memory, State) {
        return (_existing(id), state(id));
    }

    /// @notice Up to `count` proposals, newest first, starting at number `from`.
    ///         Text and artwork addresses are included.
    function getProposals(uint256 from, uint256 count)
        external
        view
        returns (Proposal[] memory list, State[] memory states)
    {
        if (from > proposalCount) from = proposalCount;
        if (count > from) count = from;
        list = new Proposal[](count);
        states = new State[](count);
        for (uint256 i; i < count; ++i) {
            list[i] = _proposals[from - i];
            states[i] = state(from - i);
        }
    }

    /// @notice Who voted what, in the order the votes came in.
    function getVotes(uint256 id, uint256 offset, uint256 count)
        external
        view
        returns (address[] memory voters, bool[] memory support)
    {
        uint256[] storage all = _votes[id];
        uint256 left = offset < all.length ? all.length - offset : 0;
        if (count > left) count = left;
        voters = new address[](count);
        support = new bool[](count);
        for (uint256 i; i < count; ++i) {
            uint256 packed = all[offset + i];
            voters[i] = address(uint160(packed));
            support[i] = packed >> 160 == 1;
        }
    }

    /// @notice The one call the treasury makes to carry out a proposal. All zero
    ///         for a plain decision.
    function actionCall(uint256 id) external view returns (address target, uint256 value, bytes memory data) {
        Action storage a = _existing(id).action;
        if (a.kind == Kind.SendMon) return (a.to, a.amount, "");
        if (a.kind == Kind.SendToken) {
            return (a.target, 0, abi.encodeWithSignature("transfer(address,uint256)", a.to, a.amount));
        }
        if (a.kind == Kind.SendNft) {
            return (
                a.target,
                0,
                abi.encodeWithSignature("safeTransferFrom(address,address,uint256)", treasury, a.to, a.amount)
            );
        }
        if (a.kind == Kind.SetArtwork) {
            return (address(nft), 0, abi.encodeWithSignature("setBaseURI(string)", a.uri));
        }
    }

    // --------------------------------------------------------------- internal

    function _existing(uint256 id) private view returns (Proposal storage p) {
        p = _proposals[id];
        if (p.start == 0) revert NoSuchProposal();
    }

    /// @return since when the caller received the NFT
    function _requireHolder(uint256 tokenId) private view returns (uint256 since) {
        if (msg.sender == treasury) revert TreasuryCannotVote();
        ISimpCultNft.TokenOwnership memory held = nft.explicitOwnershipOf(tokenId);
        if (held.addr != msg.sender || held.burned) revert NotAHolder();
        return held.startTimestamp;
    }

    /// @dev Fields an action does not use must be empty, so that nothing in a
    ///      proposal can suggest something it does not do.
    function _checkAction(Action calldata a) private view {
        bool ok;
        bool noUri = bytes(a.uri).length == 0;
        bool goodTo = a.to != address(0) && a.to != treasury;
        if (a.kind == Kind.Decision) {
            ok = a.target == address(0) && a.to == address(0) && a.amount == 0 && noUri;
        } else if (a.kind == Kind.SendMon) {
            ok = a.target == address(0) && goodTo && a.amount != 0 && noUri;
        } else if (a.kind == Kind.SendToken) {
            ok = _isOutsideContract(a.target) && a.target != address(nft) && goodTo && a.amount != 0 && noUri;
        } else if (a.kind == Kind.SendNft) {
            ok = _isOutsideContract(a.target) && goodTo && noUri;
        } else {
            ok = a.target == address(0) && a.to == address(0) && a.amount == 0 && !noUri
                && bytes(a.uri).length <= MAX_URI;
        }
        if (!ok) revert BadAction();
    }

    function _isOutsideContract(address target) private view returns (bool) {
        return target.code.length != 0 && target != treasury && target != address(this);
    }
}
