// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {TreasuryBase, MockSimpNft} from "./utils/TreasuryBase.sol";
import {SimpDAO} from "../src/SimpDAO.sol";
import {SimpPolls} from "../src/SimpPolls.sol";

contract SimpPollsTest is TreasuryBase {
    SimpPolls polls;

    function setUp() public {
        vm.warp(1_800_000_000);
        installSafe();
        nft = new MockSimpNft();
        launch(backup, 5);
        polls = new SimpPolls(dao);
        // Voter i holds NFT i.
        for (uint256 i = 1; i <= 60; ++i) {
            nft.mint(voter(i), i);
        }
        vm.warp(block.timestamp + 1 hours);
    }

    function voter(uint256 i) internal pure returns (address) {
        return address(uint160(0x10000 + i));
    }

    function answers(uint256 n) internal pure returns (string[] memory list) {
        list = new string[](n);
        for (uint256 i; i < n; ++i) {
            list[i] = string.concat("Answer ", vm.toString(i));
        }
    }

    function text(uint256 length) internal pure returns (string memory) {
        bytes memory b = new bytes(length);
        for (uint256 i; i < length; ++i) {
            b[i] = "x";
        }
        return string(b);
    }

    function openPoll(uint256 i, uint256 n) internal returns (uint256) {
        vm.prank(voter(i));
        return polls.open(i, "Title", "Why", answers(n));
    }

    function vote(uint256 id, uint256 i, uint256 option) internal {
        vm.prank(voter(i));
        polls.vote(id, option, i);
    }

    /// @dev counts[k] wallets vote for answer k
    function votes(uint256 id, uint256[3] memory counts) internal {
        uint256 next = 1;
        for (uint256 k; k < 3; ++k) {
            for (uint256 n; n < counts[k]; ++n) {
                vote(id, next++, k);
            }
        }
    }

    function endVoting() internal {
        vm.warp(block.timestamp + 3 days);
    }

    function is_(uint256 id, SimpPolls.State want) internal view {
        assertEq(uint8(polls.getPoll(id).state), uint8(want));
    }

    // --------------------------------------------------------------- the DAO

    function test_ReadsTheNftAndTreasuryFromTheDao() public view {
        assertEq(address(polls.nft()), address(nft));
        assertEq(polls.treasury(), address(safe));
    }

    function test_CannotBePutOnMonadWithoutTheDao() public {
        vm.expectRevert();
        new SimpPolls(SimpDAO(address(0xDEAD)));
    }

    function test_SameRulesAsTheDao() public view {
        assertEq(polls.QUORUM(), dao.QUORUM());
        assertEq(polls.VOTING_PERIOD(), dao.VOTING_PERIOD());
        assertEq(polls.PROPOSAL_COOLDOWN(), dao.PROPOSAL_COOLDOWN());
        assertEq(polls.MAX_TITLE(), dao.MAX_TITLE());
        assertEq(polls.MAX_DESCRIPTION(), dao.MAX_DESCRIPTION());
    }

    // ------------------------------------------------------------- the result

    function test_MostVotesWins() public {
        uint256 id = openPoll(1, 3);
        votes(id, [uint256(3), 5, 3]);
        is_(id, SimpPolls.State.Active);
        endVoting();
        is_(id, SimpPolls.State.Decided);
        SimpPolls.Poll memory p = polls.getPoll(id);
        assertEq(p.winner, 1);
        assertEq(p.total, 11);
        assertEq(p.counts[0], 3);
        assertEq(p.counts[1], 5);
        assertEq(p.counts[2], 3);
    }

    function test_TheFirstAndTheLastAnswerCanWin() public {
        uint256 id = openPoll(1, 3);
        votes(id, [uint256(6), 5, 0]);
        uint256 second_ = openPoll(2, 3);
        votes(second_, [uint256(5), 0, 6]);
        endVoting();
        is_(id, SimpPolls.State.Decided);
        assertEq(polls.getPoll(id).winner, 0);
        is_(second_, SimpPolls.State.Decided);
        assertEq(polls.getPoll(second_).winner, 2);
    }

    function test_TenVotesDecideNothing() public {
        uint256 id = openPoll(1, 3);
        votes(id, [uint256(10), 0, 0]);
        endVoting();
        is_(id, SimpPolls.State.NoResult);
    }

    function test_NoVotesDecideNothing() public {
        uint256 id = openPoll(1, 3);
        endVoting();
        is_(id, SimpPolls.State.NoResult);
    }

    function test_ATieAtTheTopDecidesNothing() public {
        uint256 id = openPoll(1, 3);
        votes(id, [uint256(5), 2, 5]);
        endVoting();
        is_(id, SimpPolls.State.NoResult);
    }

    function test_ATieBelowTheTopDoesNotMatter() public {
        uint256 id = openPoll(1, 3);
        votes(id, [uint256(3), 3, 5]);
        endVoting();
        is_(id, SimpPolls.State.Decided);
        assertEq(polls.getPoll(id).winner, 2);
    }

    /// @dev The winner always has strictly more votes than every other answer.
    function testFuzz_Result(uint8 a, uint8 b, uint8 c) public {
        uint256[3] memory n = [uint256(a % 20), b % 20, c % 20];
        uint256 id = openPoll(60, 3);
        votes(id, n);
        endVoting();
        SimpPolls.Poll memory p = polls.getPoll(id);
        uint256 total = n[0] + n[1] + n[2];
        assertEq(p.total, total);
        uint256 beaten;
        for (uint256 i; i < 3; ++i) {
            assertEq(p.counts[i], n[i]);
            if (n[p.winner] > n[i]) ++beaten;
        }
        bool decided = total >= 11 && beaten == 2;
        assertEq(uint8(p.state), uint8(decided ? SimpPolls.State.Decided : SimpPolls.State.NoResult));
    }

    // ---------------------------------------------------------------- opening

    function test_KeepsEveryWord() public {
        string[] memory options = new string[](3);
        options[0] = unicode"Rosé 🌹";
        options[1] = text(100);
        options[2] = "C";
        vm.prank(voter(1));
        uint256 id = polls.open(1, unicode"Which colour? 💜", text(4000), options);
        SimpPolls.Poll memory p = polls.getPoll(id);
        assertEq(p.proposer, voter(1));
        assertEq(p.start, block.timestamp);
        assertEq(p.end, block.timestamp + 3 days);
        assertEq(p.title, unicode"Which colour? 💜");
        assertEq(p.description, text(4000));
        assertEq(p.options.length, 3);
        assertEq(p.options[0], unicode"Rosé 🌹");
        assertEq(p.options[1], text(100));
        assertEq(p.options[2], "C");
    }

    function test_TheBiggestPollFits() public {
        string[] memory options = new string[](100);
        for (uint256 i; i < 100; ++i) {
            options[i] = text(100);
        }
        vm.prank(voter(1));
        uint256 id = polls.open(1, text(120), text(4000), options);
        vote(id, 2, 99);
        SimpPolls.Poll memory p = polls.getPoll(id);
        assertEq(p.options.length, 100);
        assertEq(p.options[99], text(100));
        assertEq(p.counts[99], 1);
        assertEq(polls.voteOf(id, voter(2)), 100);
    }

    function test_NeedsTwoToAHundredAnswers() public {
        vm.startPrank(voter(1));
        vm.expectRevert(SimpPolls.BadOptions.selector);
        polls.open(1, "Title", "", answers(0));
        vm.expectRevert(SimpPolls.BadOptions.selector);
        polls.open(1, "Title", "", answers(1));
        vm.expectRevert(SimpPolls.BadOptions.selector);
        polls.open(1, "Title", "", answers(101));
        polls.open(1, "Title", "", answers(2));
    }

    function test_RefusesEmptyAndOverlongAnswers() public {
        string[] memory options = answers(3);
        options[2] = "";
        vm.startPrank(voter(1));
        vm.expectRevert(SimpPolls.BadOptions.selector);
        polls.open(1, "Title", "", options);
        options[2] = text(101);
        vm.expectRevert(SimpPolls.BadOptions.selector);
        polls.open(1, "Title", "", options);
    }

    function test_RefusesBadTitlesAndDescriptions() public {
        vm.startPrank(voter(1));
        vm.expectRevert(SimpPolls.BadText.selector);
        polls.open(1, "", "", answers(2));
        vm.expectRevert(SimpPolls.BadText.selector);
        polls.open(1, text(121), "", answers(2));
        vm.expectRevert(SimpPolls.BadText.selector);
        polls.open(1, "Title", text(4001), answers(2));
    }

    function test_OnlyHoldersOpen() public {
        vm.prank(voter(1));
        vm.expectRevert(SimpPolls.NotAHolder.selector);
        polls.open(2, "Title", "", answers(2));

        nft.burn(3);
        vm.prank(voter(3));
        vm.expectRevert(SimpPolls.NotAHolder.selector);
        polls.open(3, "Title", "", answers(2));

        nft.mint(address(safe), 61);
        vm.prank(address(safe));
        vm.expectRevert(SimpPolls.TreasuryCannotVote.selector);
        polls.open(61, "Title", "", answers(2));
    }

    function test_OnePollADayPerWalletAndPerNft() public {
        openPoll(1, 2);
        uint256 again = block.timestamp + 1 days;
        nft.mint(voter(1), 70);
        vm.prank(voter(1));
        vm.expectRevert(abi.encodeWithSelector(SimpPolls.TooSoon.selector, again));
        polls.open(70, "Title", "", answers(2));

        vm.prank(voter(1));
        nft.transferFrom(voter(1), voter(2), 1);
        vm.prank(voter(2));
        vm.expectRevert(abi.encodeWithSelector(SimpPolls.TooSoon.selector, again));
        polls.open(1, "Title", "", answers(2));

        vm.warp(again);
        vm.prank(voter(2));
        assertEq(polls.open(1, "Title", "", answers(2)), 2);
    }

    // ----------------------------------------------------------------- voting

    function test_OneVoteForGood() public {
        uint256 id = openPoll(1, 3);
        vote(id, 2, 1);
        assertEq(polls.voteOf(id, voter(2)), 2);
        vm.prank(voter(2));
        vm.expectRevert(SimpPolls.AlreadyVoted.selector);
        polls.vote(id, 0, 2);
    }

    function test_APassedOnNftMakesNoNewVote() public {
        uint256 id = openPoll(1, 3);
        vote(id, 2, 1);
        vm.warp(block.timestamp + 1 hours);
        vm.prank(voter(2));
        nft.transferFrom(voter(2), address(0xF00D), 2);
        vm.prank(address(0xF00D));
        vm.expectRevert(SimpPolls.HeldTooLate.selector);
        polls.vote(id, 0, 2);
    }

    function test_AnNftReceivedInTheSameSecondDoesNotVote() public {
        nft.mint(address(0xF00D), 80);
        uint256 id = openPoll(1, 3);
        vm.prank(address(0xF00D));
        vm.expectRevert(SimpPolls.HeldTooLate.selector);
        polls.vote(id, 0, 80);
    }

    function test_OnlyHoldersVote() public {
        uint256 id = openPoll(1, 3);
        vm.prank(address(0xF00D));
        vm.expectRevert(SimpPolls.NotAHolder.selector);
        polls.vote(id, 0, 2);

        vm.prank(address(safe));
        vm.expectRevert(SimpPolls.TreasuryCannotVote.selector);
        polls.vote(id, 0, 2);
    }

    function test_RefusesAnswersThatAreNotThere() public {
        uint256 id = openPoll(1, 3);
        vm.startPrank(voter(2));
        vm.expectRevert(SimpPolls.NoSuchOption.selector);
        polls.vote(id, 3, 2);
        vm.expectRevert(SimpPolls.NoSuchOption.selector);
        polls.vote(id, type(uint256).max, 2);
    }

    function test_VotingEndsAfterThreeDays() public {
        uint256 id = openPoll(1, 3);
        vm.warp(block.timestamp + 3 days - 1);
        vote(id, 2, 0);
        vm.warp(block.timestamp + 1);
        vm.prank(voter(3));
        vm.expectRevert(SimpPolls.VotingClosed.selector);
        polls.vote(id, 0, 3);
    }

    // -------------------------------------------------------------- canceling

    function test_CancelOnlyByTheProposerBeforeAnyVote() public {
        uint256 id = openPoll(1, 3);
        vm.prank(voter(2));
        vm.expectRevert(SimpPolls.OnlyProposer.selector);
        polls.cancel(id);

        vm.startPrank(voter(1));
        polls.cancel(id);
        is_(id, SimpPolls.State.Canceled);
        vm.expectRevert(SimpPolls.VotingClosed.selector);
        polls.cancel(id);
        vm.expectRevert(SimpPolls.VotingClosed.selector);
        polls.vote(id, 0, 1);
        vm.stopPrank();
        endVoting();
        is_(id, SimpPolls.State.Canceled);
    }

    function test_NoCancelOnceSomeoneVotedOrTimeIsUp() public {
        uint256 id = openPoll(1, 3);
        vote(id, 2, 0);
        vm.prank(voter(1));
        vm.expectRevert(SimpPolls.VotingStarted.selector);
        polls.cancel(id);

        uint256 other = openPoll(3, 3);
        endVoting();
        vm.prank(voter(3));
        vm.expectRevert(SimpPolls.VotingClosed.selector);
        polls.cancel(other);
    }

    // ---------------------------------------------------------------- reading

    function test_UnknownPolls() public {
        vm.expectRevert(SimpPolls.NoSuchProposal.selector);
        polls.getPoll(0);
        vm.expectRevert(SimpPolls.NoSuchProposal.selector);
        polls.getPoll(1);
        vm.prank(voter(1));
        vm.expectRevert(SimpPolls.NoSuchProposal.selector);
        polls.vote(1, 0, 1);
        assertEq(polls.getPolls(5, 5).length, 0);
    }

    function test_NewestFirstInPages() public {
        for (uint256 i = 1; i <= 5; ++i) {
            vm.prank(voter(i));
            polls.open(i, vm.toString(i), "", answers(2));
        }
        SimpPolls.Poll[] memory page = polls.getPolls(99, 2);
        assertEq(page.length, 2);
        assertEq(page[0].title, "5");
        assertEq(page[1].title, "4");
        page = polls.getPolls(3, 10);
        assertEq(page.length, 3);
        assertEq(page[0].title, "3");
        assertEq(page[2].title, "1");
    }

    function test_VotesInOrder() public {
        uint256 id = openPoll(1, 3);
        vote(id, 4, 2);
        vote(id, 2, 0);
        vote(id, 3, 1);
        (address[] memory who, uint8[] memory what) = polls.getVotes(id, 0, 10);
        assertEq(who.length, 3);
        assertEq(who[0], voter(4));
        assertEq(what[0], 2);
        assertEq(who[1], voter(2));
        assertEq(what[1], 0);
        (who, what) = polls.getVotes(id, 2, 10);
        assertEq(who.length, 1);
        assertEq(who[0], voter(3));
        assertEq(what[0], 1);
        (who,) = polls.getVotes(id, 9, 10);
        assertEq(who.length, 0);
    }

    /// @dev Ten of the biggest polls on one page stay well under what a node allows for a read.
    function test_APageOfTheBiggestPollsIsCheapToRead() public {
        string[] memory options = new string[](100);
        for (uint256 i; i < 100; ++i) {
            options[i] = text(100);
        }
        for (uint256 i = 1; i <= 10; ++i) {
            vm.prank(voter(i));
            polls.open(i, text(120), text(4000), options);
        }
        uint256 before = gasleft();
        polls.getPolls(10, 10);
        assertLt(before - gasleft(), 15_000_000);
    }
}
