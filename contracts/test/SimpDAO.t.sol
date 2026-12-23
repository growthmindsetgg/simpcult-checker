// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {TreasuryBase, MockSimpNft} from "./utils/TreasuryBase.sol";
import {SimpDAO} from "../src/SimpDAO.sol";
import {SafeV141} from "../src/treasury/ISafe.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract Token is ERC20("Token", "T") {
    constructor(address to) {
        _mint(to, 1000 ether);
    }
}

contract SimpDAOTest is TreasuryBase {
    address friend = address(0xF00D);

    function setUp() public {
        vm.warp(1_800_000_000);
        installSafe();
        nft = new MockSimpNft();
        launch(backup, 5);
        vm.deal(address(safe), 100 ether);
        // Voter i holds NFT i.
        for (uint256 i = 1; i <= 60; ++i) {
            nft.mint(voter(i), i);
        }
        vm.warp(block.timestamp + 1 hours);
    }

    function voter(uint256 i) internal pure returns (address) {
        return address(uint160(0x10000 + i));
    }

    function words() internal pure returns (SimpDAO.Action memory a) {}

    function open(uint256 i, SimpDAO.Action memory a) internal returns (uint256) {
        vm.prank(voter(i));
        return dao.propose(i, "Title", "Why", a);
    }

    function vote(uint256 id, uint256 i, bool yes) internal {
        vm.prank(voter(i));
        dao.castVote(id, yes, i);
    }

    function votes(uint256 id, uint256 yes, uint256 no) internal {
        for (uint256 i = 1; i <= yes + no; ++i) {
            vote(id, i, i <= yes);
        }
    }

    function endVoting() internal {
        vm.warp(block.timestamp + 3 days);
    }

    function is_(uint256 id, SimpDAO.State want) internal view {
        assertEq(uint8(dao.state(id)), uint8(want));
    }

    // --------------------------------------------------------- the pass rule

    function test_TenVotesAreNotEnough() public {
        uint256 id = open(1, words());
        votes(id, 10, 0);
        endVoting();
        is_(id, SimpDAO.State.Defeated);
    }

    function test_ElevenVotesPass() public {
        uint256 id = open(1, words());
        votes(id, 6, 5);
        is_(id, SimpDAO.State.Active);
        endVoting();
        is_(id, SimpDAO.State.Passed);
    }

    function test_ATieFails() public {
        uint256 id = open(1, words());
        votes(id, 6, 6);
        endVoting();
        is_(id, SimpDAO.State.Defeated);
    }

    function testFuzz_PassRule(uint256 yes, uint256 no) public {
        yes = bound(yes, 0, 30);
        no = bound(no, 0, 30);
        uint256 id = open(1, words());
        votes(id, yes, no);
        endVoting();
        is_(id, yes + no >= 11 && yes > no ? SimpDAO.State.Passed : SimpDAO.State.Defeated);
        (SimpDAO.Proposal memory p,) = dao.getProposal(id);
        assertEq(p.forVotes, yes);
        assertEq(p.againstVotes, no);
        (address[] memory who, bool[] memory how) = dao.getVotes(id, 0, 100);
        assertEq(who.length, yes + no);
        for (uint256 i; i < who.length; ++i) {
            assertEq(who[i], voter(i + 1));
            assertEq(how[i], i < yes);
        }
    }

    function test_APassedVoteRunsOut() public {
        uint256 id = open(1, words());
        votes(id, 11, 0);
        endVoting();
        vm.warp(block.timestamp + 30 days - 1);
        is_(id, SimpDAO.State.Passed);
        vm.warp(block.timestamp + 1);
        is_(id, SimpDAO.State.Expired);
        vm.prank(address(safe));
        vm.expectRevert(SimpDAO.NotPassed.selector);
        dao.markExecuted(id);
    }

    // --------------------------------------------------------- who can take part

    function test_OnlyHoldersPropose() public {
        vm.prank(friend);
        vm.expectRevert(SimpDAO.NotAHolder.selector);
        dao.propose(1, "T", "", words());
        vm.prank(friend);
        vm.expectRevert(SimpDAO.NotAHolder.selector);
        dao.propose(9999, "T", "", words());
    }

    function test_OnlyHoldersVote() public {
        uint256 id = open(1, words());
        vm.prank(friend);
        vm.expectRevert(SimpDAO.NotAHolder.selector);
        dao.castVote(id, true, 1);
        nft.burn(2);
        vm.prank(voter(2));
        vm.expectRevert(SimpDAO.NotAHolder.selector);
        dao.castVote(id, true, 2);
    }

    function test_OneVotePerWalletHoweverManyNfts() public {
        nft.mint(voter(1), 100);
        nft.mint(voter(1), 101);
        vm.warp(block.timestamp + 1);
        uint256 id = open(1, words());
        vote(id, 1, true);
        vm.prank(voter(1));
        vm.expectRevert(SimpDAO.AlreadyVoted.selector);
        dao.castVote(id, true, 100);
        vm.prank(voter(1));
        vm.expectRevert(SimpDAO.AlreadyVoted.selector);
        dao.castVote(id, false, 1);
        assertEq(dao.voteOf(id, voter(1)), 2);
    }

    function test_PassingOneNftAroundMakesNoVotes() public {
        uint256 id = open(1, words());
        vote(id, 2, true);
        vm.prank(voter(2));
        nft.transferFrom(voter(2), friend, 2);
        vm.prank(friend);
        vm.expectRevert(SimpDAO.HeldTooLate.selector);
        dao.castVote(id, true, 2);
        // Nor with an NFT that has not voted yet, nor later on.
        vm.prank(voter(3));
        nft.transferFrom(voter(3), friend, 3);
        vm.warp(block.timestamp + 1 days);
        vm.prank(friend);
        vm.expectRevert(SimpDAO.HeldTooLate.selector);
        dao.castVote(id, true, 3);
        // The next proposal counts it.
        vm.warp(block.timestamp + 1);
        uint256 next = open(4, words());
        vm.prank(friend);
        dao.castVote(next, true, 3);
    }

    function test_ReceivedInTheSameSecondIsTooLate() public {
        vm.prank(voter(2));
        nft.transferFrom(voter(2), friend, 2);
        uint256 id = open(1, words());
        vm.prank(friend);
        vm.expectRevert(SimpDAO.HeldTooLate.selector);
        dao.castVote(id, true, 2);
    }

    function test_TreasuryTakesNoPart() public {
        nft.mint(address(safe), 200);
        vm.warp(block.timestamp + 1);
        vm.prank(address(safe));
        vm.expectRevert(SimpDAO.TreasuryCannotVote.selector);
        dao.propose(200, "T", "", words());
        uint256 id = open(1, words());
        vm.prank(address(safe));
        vm.expectRevert(SimpDAO.TreasuryCannotVote.selector);
        dao.castVote(id, true, 200);
    }

    // ------------------------------------------------------------------- time

    function test_VotingClosesOnTime() public {
        uint256 id = open(1, words());
        vm.warp(block.timestamp + 3 days - 1);
        vote(id, 1, true);
        vm.warp(block.timestamp + 1);
        vm.prank(voter(2));
        vm.expectRevert(SimpDAO.VotingClosed.selector);
        dao.castVote(id, true, 2);
    }

    function test_OneProposalADayPerWalletAndPerNft() public {
        uint256 at = block.timestamp + 1 days;
        nft.mint(voter(1), 100);
        open(1, words());
        bytes memory err = abi.encodeWithSelector(SimpDAO.TooSoon.selector, at);
        vm.prank(voter(1));
        vm.expectRevert(err);
        dao.propose(100, "T", "", words());
        vm.prank(voter(1));
        nft.transferFrom(voter(1), friend, 1);
        vm.prank(friend);
        vm.expectRevert(err);
        dao.propose(1, "T", "", words());
        vm.warp(at);
        vm.prank(friend);
        dao.propose(1, "T", "", words());
    }

    // ----------------------------------------------------------------- cancel

    function test_CancelOnlyByProposerBeforeAnyVote() public {
        uint256 id = open(1, words());
        vm.prank(voter(2));
        vm.expectRevert(SimpDAO.OnlyProposer.selector);
        dao.cancel(id);
        vm.prank(voter(1));
        dao.cancel(id);
        is_(id, SimpDAO.State.Canceled);
        vm.prank(voter(2));
        vm.expectRevert(SimpDAO.VotingClosed.selector);
        dao.castVote(id, true, 2);
        vm.prank(voter(1));
        vm.expectRevert(SimpDAO.VotingClosed.selector);
        dao.cancel(id);

        uint256 other = open(3, words());
        vote(other, 2, false);
        vm.prank(voter(3));
        vm.expectRevert(SimpDAO.VotingStarted.selector);
        dao.cancel(other);
    }

    function test_UnknownProposals() public {
        vm.expectRevert(SimpDAO.NoSuchProposal.selector);
        dao.state(1);
        vm.expectRevert(SimpDAO.NoSuchProposal.selector);
        dao.getProposal(0);
        vm.prank(voter(1));
        vm.expectRevert(SimpDAO.NoSuchProposal.selector);
        dao.castVote(1, true, 1);
        (SimpDAO.Proposal[] memory list,) = dao.getProposals(10, 10);
        assertEq(list.length, 0);
    }

    // --------------------------------------------------------------- contents

    function test_TextLimits() public {
        vm.startPrank(voter(1));
        vm.expectRevert(SimpDAO.BadText.selector);
        dao.propose(1, "", "", words());
        vm.expectRevert(SimpDAO.BadText.selector);
        dao.propose(1, string(new bytes(121)), "", words());
        vm.expectRevert(SimpDAO.BadText.selector);
        dao.propose(1, "T", string(new bytes(4001)), words());
        dao.propose(1, string(new bytes(120)), string(new bytes(4000)), words());
    }

    function _bad(SimpDAO.Kind kind, address target, address to, uint256 amount, string memory uri) private {
        vm.prank(voter(1));
        vm.expectRevert(SimpDAO.BadAction.selector);
        dao.propose(1, "T", "", SimpDAO.Action(kind, target, to, amount, uri));
    }

    function test_ActionsMustBeWhole() public {
        address token = address(new Token(friend));
        _bad(SimpDAO.Kind.Decision, address(0), friend, 0, "");
        _bad(SimpDAO.Kind.Decision, token, address(0), 0, "");
        _bad(SimpDAO.Kind.Decision, address(0), address(0), 1, "");
        _bad(SimpDAO.Kind.Decision, address(0), address(0), 0, "x");
        _bad(SimpDAO.Kind.SendMon, address(0), address(0), 1, "");
        _bad(SimpDAO.Kind.SendMon, address(0), address(safe), 1, "");
        _bad(SimpDAO.Kind.SendMon, address(0), friend, 0, "");
        _bad(SimpDAO.Kind.SendMon, token, friend, 1, "");
        _bad(SimpDAO.Kind.SendMon, address(0), friend, 1, "x");
        _bad(SimpDAO.Kind.SendToken, friend, friend, 1, ""); // no contract there
        _bad(SimpDAO.Kind.SendToken, address(nft), friend, 1, "");
        _bad(SimpDAO.Kind.SendToken, address(safe), friend, 1, "");
        _bad(SimpDAO.Kind.SendToken, address(dao), friend, 1, "");
        _bad(SimpDAO.Kind.SendToken, token, friend, 0, "");
        _bad(SimpDAO.Kind.SendNft, friend, friend, 1, "");
        _bad(SimpDAO.Kind.SendNft, address(nft), address(0), 1, "");
        _bad(SimpDAO.Kind.SetArtwork, address(0), address(0), 0, "");
        _bad(SimpDAO.Kind.SetArtwork, address(0), address(0), 0, string(new bytes(201)));
        _bad(SimpDAO.Kind.SetArtwork, address(nft), address(0), 0, "ipfs://x/");
    }

    function test_ListsNewestFirst() public {
        for (uint256 i = 1; i <= 5; ++i) {
            vm.prank(voter(i));
            dao.propose(i, string(abi.encodePacked("P", bytes1(uint8(48 + i)))), "", words());
        }
        (SimpDAO.Proposal[] memory list, SimpDAO.State[] memory states) = dao.getProposals(dao.proposalCount(), 2);
        assertEq(list.length, 2);
        assertEq(states.length, 2);
        assertEq(list[0].title, "P5");
        assertEq(list[1].title, "P4");
        (list,) = dao.getProposals(3, 10);
        assertEq(list.length, 3);
        assertEq(list[2].title, "P1");
        (address[] memory who,) = dao.getVotes(1, 5, 5);
        assertEq(who.length, 0);
    }

    // ----------------------------------------------- carrying it out, treasury side

    function _carryOut(uint256 id) private {
        (address target, uint256 value, bytes memory data) = dao.actionCall(id);
        execBatch(MAIN, SECOND, pair(address(dao), abi.encodeCall(dao.markExecuted, (id)), target, value, data));
        is_(id, SimpDAO.State.Executed);
    }

    function _pass(uint256 proposer, SimpDAO.Action memory a) private returns (uint256 id) {
        id = open(proposer, a);
        votes(id, 11, 0);
        endVoting();
    }

    function test_TreasuryCarriesOutEachKindOfAction() public {
        Token token = new Token(address(safe));
        nft.mint(address(safe), 300);
        nft.transferOwnership(address(safe));

        _carryOut(_pass(1, SimpDAO.Action(SimpDAO.Kind.SendMon, address(0), friend, 7 ether, "")));
        assertEq(friend.balance, 7 ether);
        _carryOut(_pass(1, SimpDAO.Action(SimpDAO.Kind.SendToken, address(token), friend, 8 ether, "")));
        assertEq(token.balanceOf(friend), 8 ether);
        _carryOut(_pass(1, SimpDAO.Action(SimpDAO.Kind.SendNft, address(nft), friend, 300, "")));
        assertEq(nft.ownerOf(300), friend);
        _carryOut(_pass(1, SimpDAO.Action(SimpDAO.Kind.SetArtwork, address(0), address(0), 0, "ipfs://new/")));
        assertEq(nft.baseURI(), "ipfs://new/");

        uint256 id = _pass(1, words());
        (address target, uint256 value, bytes memory data) = dao.actionCall(id);
        assertTrue(target == address(0) && value == 0 && data.length == 0);
        exec(MAIN, SECOND, address(dao), 0, abi.encodeCall(dao.markExecuted, (id)));
        is_(id, SimpDAO.State.Executed);
    }

    function test_OnlyPassedAndOnlyOnce() public {
        uint256 id = open(1, SimpDAO.Action(SimpDAO.Kind.SendMon, address(0), friend, 1 ether, ""));
        votes(id, 11, 0);
        vm.prank(address(safe));
        vm.expectRevert(SimpDAO.NotPassed.selector); // still voting
        dao.markExecuted(id);
        endVoting();
        vm.prank(main);
        vm.expectRevert(SimpDAO.OnlyTreasury.selector);
        dao.markExecuted(id);
        _carryOut(id);

        // A second go fails as a whole, so the money does not leave twice.
        (address target, uint256 value, bytes memory data) = dao.actionCall(id);
        bytes memory batch = pair(address(dao), abi.encodeCall(dao.markExecuted, (id)), target, value, data);
        bytes memory s = sigs(MAIN, SECOND, txHash(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1));
        vm.expectRevert("GS013");
        submit(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1, s);
        assertEq(friend.balance, 1 ether);

        uint256 lost = open(20, words());
        endVoting();
        vm.prank(address(safe));
        vm.expectRevert(SimpDAO.NotPassed.selector);
        dao.markExecuted(lost);
    }

    function test_APassedVoteAloneMovesNothing() public {
        uint256 id = _pass(1, SimpDAO.Action(SimpDAO.Kind.SendMon, address(0), friend, 1 ether, ""));
        is_(id, SimpDAO.State.Passed);
        assertEq(address(safe).balance, 100 ether);
        (address target, uint256 value, bytes memory data) = dao.actionCall(id);
        bytes memory batch = pair(address(dao), abi.encodeCall(dao.markExecuted, (id)), target, value, data);
        bytes memory s = sigs(SECOND, BACKUP, txHash(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1));
        vm.expectRevert();
        submit(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1, s);
    }
}
