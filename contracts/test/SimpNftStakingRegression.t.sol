// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SimpNftStaking} from "../src/SimpNftStaking.sol";
import {StakingTestBase} from "./utils/StakingTestBase.sol";

/// Regression tests for the adversarial review of SimpNftStaking
/// (review-staking-contracts.md). `test_Regression_*` prove a finding is fixed;
/// `test_KnownLimitation_*` pin down documented behaviour for non-standard
/// collections that the contract deliberately does not defend against.

interface IXReceiver {
    function onERC721Received(address, address, uint256, bytes calldata) external returns (bytes4);
}

/// ERC-721 mock with two switchable non-standard behaviours:
///  - laxFrom: authorises the CALLER against the real owner but ignores the
///    `from` argument (moves the token from whoever owns it).
///  - stickyApproval: does not clear `getApproved` on transfer.
/// With both switches off it behaves like a standard ERC-721.
contract XConfigurableERC721 {
    mapping(uint256 => address) public ownerOf;
    mapping(uint256 => address) public getApproved;
    mapping(address => mapping(address => bool)) public isApprovedForAll;
    bool public immutable laxFrom;
    bool public immutable stickyApproval;

    constructor(bool laxFrom_, bool sticky_) {
        laxFrom = laxFrom_;
        stickyApproval = sticky_;
    }

    function mint(address to, uint256 id) external {
        ownerOf[id] = to;
    }

    function approve(address s, uint256 id) external {
        address o = ownerOf[id];
        require(msg.sender == o || isApprovedForAll[o][msg.sender], "auth");
        getApproved[id] = s;
    }

    function setApprovalForAll(address op, bool ok) external {
        isApprovedForAll[msg.sender][op] = ok;
    }

    function transferFrom(address from, address to, uint256 id) public {
        address o = ownerOf[id];
        if (!laxFrom) require(from == o, "wrong from");
        require(msg.sender == o || isApprovedForAll[o][msg.sender] || getApproved[id] == msg.sender, "auth");
        ownerOf[id] = to;
        if (!stickyApproval) delete getApproved[id];
    }

    function safeTransferFrom(address from, address to, uint256 id) external {
        transferFrom(from, to, id);
        if (to.code.length != 0) {
            require(IXReceiver(to).onERC721Received(msg.sender, from, id, "") == IXReceiver.onERC721Received.selector, "rcv");
        }
    }
}

contract SimpNftStakingRegressionTest is StakingTestBase {
    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    address mallory = address(0xBAD);

    function _deploy(XConfigurableERC721 c) internal returns (SimpNftStaking s) {
        address[] memory cs = new address[](1);
        cs[0] = address(c);
        s = new SimpNftStaking(cs);
    }

    // ───────── C-2 (fixed): setGame restarts `since` ─────────
    /// Switching game right before a snapshot no longer carries the old
    /// game's time over: `since` (and the GameSet timestamp) mark the switch.
    function test_Regression_SetGameRestartsSince() public {
        XConfigurableERC721 c = new XConfigurableERC721(false, false);
        SimpNftStaking s = _deploy(c);
        c.mint(alice, 1);
        vm.prank(alice);
        c.setApprovalForAll(address(s), true);

        vm.warp(1_000_000);
        vm.prank(alice);
        s.stake(address(c), ids1(1), 0); // game 0 for 30 days
        vm.warp(1_000_000 + 30 days);
        vm.expectEmit(true, true, true, true, address(s));
        emit SimpNftStaking.GameSet(alice, address(c), 1, 2, 1_000_000 + 30 days);
        vm.prank(alice);
        s.setGame(address(c), ids1(1), 2);
        (address staker, uint64 since, uint8 game) = s.stakeOf(address(c), 1);
        eqAddr(staker, alice, "still alice");
        eq(game, 2, "game 2 now");
        eq(since, 1_000_000 + 30 days, "since restarts at the switch");
        eq(block.timestamp - since, 0, "game 2 has 0 seconds, not 30 days");
    }

    // ───────── C-4 (fixed): stake checks ownerOf == msg.sender itself ─────────
    /// Even with a collection that ignores `from`, nobody can stake (and then
    /// unstake to themselves) a token they don't own.
    function test_Regression_LaxCollectionCannotStakeVictimToken() public {
        XConfigurableERC721 c = new XConfigurableERC721(true, false);
        SimpNftStaking s = _deploy(c);
        c.mint(bob, 7);
        vm.prank(bob);
        c.setApprovalForAll(address(s), true); // normal staking prerequisite

        vm.prank(mallory);
        vm.expectRevert(SimpNftStaking.NotTokenOwner.selector);
        s.stake(address(c), ids1(7), 0);
        (address staker,,) = s.stakeOf(address(c), 7);
        eqAddr(staker, address(0), "no record");
        eqAddr(c.ownerOf(7), bob, "bob keeps his NFT");

        // the real owner can still stake it normally
        vm.prank(bob);
        s.stake(address(c), ids1(7), 1);
        (staker,,) = s.stakeOf(address(c), 7);
        eqAddr(staker, bob, "bob staked");
    }

    /// A token plain-transferred into the contract stays uncredited: the
    /// contract owns it, so nobody passes the ownerOf check.
    function test_Regression_LaxCollectionStuckTokenNotClaimable() public {
        XConfigurableERC721 c = new XConfigurableERC721(true, false);
        SimpNftStaking s = _deploy(c);
        c.mint(alice, 9);
        vm.prank(alice);
        c.transferFrom(alice, address(s), 9);

        vm.prank(mallory);
        vm.expectRevert(SimpNftStaking.NotTokenOwner.selector);
        s.stake(address(c), ids1(9), 0);
        vm.prank(alice); // not even the original sender
        vm.expectRevert(SimpNftStaking.NotTokenOwner.selector);
        s.stake(address(c), ids1(9), 0);
        eqAddr(c.ownerOf(9), address(s), "still held, uncredited");
        (address staker,,) = s.stakeOf(address(c), 9);
        eqAddr(staker, address(0), "no record");
    }

    // ───────── C-5 (known limitation): sticky per-token approval ─────────
    /// A collection that does not clear `getApproved` on transfer lets a stale
    /// approved spender pull the staked NFT out. The contract does not defend
    /// against this (trust assumption: allowed collections are standard,
    /// OZ / Solmate / Solady / ERC721A all clear it). The indexer should
    /// cross-check ownerOf(id) == staking. Pinned here so a change is noticed.
    function test_KnownLimitation_StickyApprovalPullsStakedToken() public {
        XConfigurableERC721 c = new XConfigurableERC721(false, true);
        SimpNftStaking s = _deploy(c);
        c.mint(alice, 3);
        vm.startPrank(alice);
        c.approve(mallory, 3); // e.g. an old marketplace listing
        c.setApprovalForAll(address(s), true);
        s.stake(address(c), ids1(3), 1);
        vm.stopPrank();

        vm.prank(mallory);
        c.transferFrom(address(s), mallory, 3);
        eqAddr(c.ownerOf(3), mallory, "pulled out by a stale approval");
        (address staker,,) = s.stakeOf(address(c), 3);
        eqAddr(staker, alice, "ghost record remains");
        vm.prank(alice);
        vm.expectRevert(bytes("wrong from"));
        s.unstake(address(c), ids1(3));
    }

    /// The same collection with standard (clearing) approvals is safe.
    function test_Regression_StandardApprovalClearedOnStake() public {
        XConfigurableERC721 c = new XConfigurableERC721(false, false);
        SimpNftStaking s = _deploy(c);
        c.mint(alice, 3);
        vm.startPrank(alice);
        c.approve(mallory, 3);
        c.setApprovalForAll(address(s), true);
        s.stake(address(c), ids1(3), 1);
        vm.stopPrank();

        vm.prank(mallory);
        vm.expectRevert(bytes("auth"));
        c.transferFrom(address(s), mallory, 3);
        eqAddr(c.ownerOf(3), address(s), "still staked");
    }
}
