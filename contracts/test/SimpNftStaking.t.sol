// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SimpNftStaking} from "../src/SimpNftStaking.sol";
import {StakingTestBase} from "./utils/StakingTestBase.sol";

interface IERC721ReceiverMock {
    function onERC721Received(address, address, uint256, bytes calldata) external returns (bytes4);
}

/// Minimal ERC-721 that bubbles the receiver's revert data.
contract MockERC721 {
    error NotOwnerNorApproved();
    error WrongFrom();
    error NonReceiver();
    error ZeroTo();

    mapping(uint256 => address) public ownerOf;
    mapping(address => uint256) public balanceOf;
    mapping(uint256 => address) public getApproved;
    mapping(address => mapping(address => bool)) public isApprovedForAll;

    function mint(address to, uint256 id) external {
        require(ownerOf[id] == address(0), "minted");
        ownerOf[id] = to;
        balanceOf[to]++;
    }

    function approve(address spender, uint256 id) external {
        address o = ownerOf[id];
        if (msg.sender != o && !isApprovedForAll[o][msg.sender]) revert NotOwnerNorApproved();
        getApproved[id] = spender;
    }

    function setApprovalForAll(address op, bool ok) external {
        isApprovedForAll[msg.sender][op] = ok;
    }

    function transferFrom(address from, address to, uint256 id) public {
        if (from != ownerOf[id]) revert WrongFrom();
        if (to == address(0)) revert ZeroTo();
        if (msg.sender != from && !isApprovedForAll[from][msg.sender] && getApproved[id] != msg.sender) {
            revert NotOwnerNorApproved();
        }
        balanceOf[from]--;
        balanceOf[to]++;
        ownerOf[id] = to;
        delete getApproved[id];
    }

    function safeTransferFrom(address from, address to, uint256 id) external {
        safeTransferFrom(from, to, id, "");
    }

    function safeTransferFrom(address from, address to, uint256 id, bytes memory data) public {
        transferFrom(from, to, id);
        if (to.code.length != 0) {
            try IERC721ReceiverMock(to).onERC721Received(msg.sender, from, id, data) returns (bytes4 r) {
                if (r != IERC721ReceiverMock.onERC721Received.selector) revert NonReceiver();
            } catch (bytes memory reason) {
                if (reason.length == 0) revert NonReceiver();
                assembly {
                    revert(add(reason, 32), mload(reason))
                }
            }
        }
    }
}

/// A staker contract with no ERC-721 receiver hook.
contract NoReceiverStaker {
    SimpNftStaking public immutable staking;
    MockERC721 public immutable nft;

    constructor(SimpNftStaking s, MockERC721 n) {
        staking = s;
        nft = n;
        n.setApprovalForAll(address(s), true);
    }

    function stake(uint256[] calldata ids, uint8 game) external {
        staking.stake(address(nft), ids, game);
    }

    function unstake(uint256[] calldata ids) external {
        staking.unstake(address(nft), ids);
    }

    function unstakeTo(uint256[] calldata ids, address to) external {
        staking.unstakeTo(address(nft), ids, to);
    }
}

/// A staker contract whose receiver hook tries to re-enter the staking contract.
contract ReentrantStaker {
    SimpNftStaking public immutable staking;
    MockERC721 public immutable nft;
    uint256 public otherId;
    uint8 public mode; // 0 = unstake, 1 = stake, 2 = setGame, 3 = unstakeTo
    bytes4 public caught;
    bool public attempted;

    constructor(SimpNftStaking s, MockERC721 n) {
        staking = s;
        nft = n;
        n.setApprovalForAll(address(s), true);
    }

    function stake(uint256[] calldata ids) external {
        staking.stake(address(nft), ids, 0);
    }

    function attack(uint256[] calldata ids, uint256 other, uint8 mode_) external {
        otherId = other;
        mode = mode_;
        staking.unstake(address(nft), ids);
    }

    function onERC721Received(address, address, uint256, bytes calldata) external returns (bytes4) {
        if (msg.sender == address(nft) && !attempted) {
            attempted = true;
            uint256[] memory a = new uint256[](1);
            a[0] = otherId;
            if (mode == 0) {
                try staking.unstake(address(nft), a) {} catch (bytes memory r) { caught = bytes4(r); }
            } else if (mode == 1) {
                try staking.stake(address(nft), a, 0) {} catch (bytes memory r) { caught = bytes4(r); }
            } else if (mode == 2) {
                try staking.setGame(address(nft), a, 1) {} catch (bytes memory r) { caught = bytes4(r); }
            } else {
                try staking.unstakeTo(address(nft), a, address(this)) {} catch (bytes memory r) { caught = bytes4(r); }
            }
        }
        return this.onERC721Received.selector;
    }
}

contract SimpNftStakingTest is StakingTestBase {
    SimpNftStaking staking;
    MockERC721 chog;
    MockERC721 moncock;
    MockERC721 outsider;

    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    address carol = address(0xCA201);

    function setUp() public {
        chog = new MockERC721();
        moncock = new MockERC721();
        outsider = new MockERC721();
        address[] memory cs = new address[](2);
        cs[0] = address(chog);
        cs[1] = address(moncock);
        staking = new SimpNftStaking(cs);

        for (uint256 i = 1; i <= 5; ++i) {
            chog.mint(alice, i);
            moncock.mint(alice, i);
            outsider.mint(alice, i);
        }
        for (uint256 i = 11; i <= 15; ++i) {
            chog.mint(bob, i);
            moncock.mint(bob, i);
        }
        vm.prank(alice);
        chog.setApprovalForAll(address(staking), true);
        vm.prank(alice);
        moncock.setApprovalForAll(address(staking), true);
        vm.prank(alice);
        outsider.setApprovalForAll(address(staking), true);
        vm.prank(bob);
        chog.setApprovalForAll(address(staking), true);
        vm.prank(bob);
        moncock.setApprovalForAll(address(staking), true);
        vm.warp(1_000_000);
    }

    function checkStake(MockERC721 c, uint256 id, address who, uint256 since, uint8 game) internal view {
        (address s, uint64 t, uint8 g) = staking.stakeOf(address(c), id);
        eqAddr(s, who, "staker");
        eq(t, since, "since");
        eq(g, game, "game");
        if (who != address(0)) eqAddr(c.ownerOf(id), address(staking), "custody");
    }

    // ───────────── constructor ─────────────
    function test_ConstructorStoresCollections() public view {
        address[] memory cs = staking.collections();
        eq(cs.length, 2, "len");
        eqAddr(cs[0], address(chog), "c0");
        eqAddr(cs[1], address(moncock), "c1");
        isTrue(staking.isAllowedCollection(address(chog)), "chog allowed");
        isTrue(!staking.isAllowedCollection(address(outsider)), "outsider not allowed");
    }

    function test_RevertWhen_ConstructorBadInput() public {
        address[] memory none = new address[](0);
        vm.expectRevert(SimpNftStaking.NoCollections.selector);
        new SimpNftStaking(none);

        address[] memory z = new address[](1);
        vm.expectRevert(SimpNftStaking.ZeroAddress.selector);
        new SimpNftStaking(z);

        address[] memory eoa = new address[](1);
        eoa[0] = address(0xBEEF);
        vm.expectRevert(SimpNftStaking.NotAContract.selector);
        new SimpNftStaking(eoa);

        address[] memory dup = new address[](2);
        dup[0] = address(chog);
        dup[1] = address(chog);
        vm.expectRevert(SimpNftStaking.DuplicateCollection.selector);
        new SimpNftStaking(dup);
    }

    // ───────────── stake / unstake ─────────────
    function test_StakeUnstakeRoundTrip() public {
        vm.prank(alice);
        staking.stake(address(chog), ids1(1), 2);
        checkStake(chog, 1, alice, 1_000_000, 2);
        eq(staking.stakedCount(alice), 1, "count");
        eq(staking.stakedCountIn(address(chog), alice), 1, "countIn");

        vm.warp(1_000_500);
        vm.prank(alice);
        staking.unstake(address(chog), ids1(1));
        checkStake(chog, 1, address(0), 0, 0);
        eqAddr(chog.ownerOf(1), alice, "returned");
        eq(staking.stakedCount(alice), 0, "count after");
        eq(staking.stakedCountIn(address(chog), alice), 0, "countIn after");

        // can stake again afterwards
        vm.prank(alice);
        staking.stake(address(chog), ids1(1), 0);
        checkStake(chog, 1, alice, 1_000_500, 0);
    }

    function test_StakeWithSingleApproval() public {
        vm.prank(carol);
        chog.setApprovalForAll(address(staking), false);
        chog.mint(carol, 99);
        vm.prank(carol);
        chog.approve(address(staking), 99);
        vm.prank(carol);
        staking.stake(address(chog), ids1(99), 1);
        checkStake(chog, 99, carol, 1_000_000, 1);
    }

    function test_BatchStakeAcrossCollections() public {
        vm.prank(alice);
        staking.stake(address(chog), ids3(1, 2, 3), 1);
        vm.prank(alice);
        staking.stake(address(moncock), ids2(1, 2), 0);
        eq(staking.stakedCount(alice), 5, "total");
        eq(staking.stakedCountIn(address(chog), alice), 3, "chog");
        eq(staking.stakedCountIn(address(moncock), alice), 2, "moncock");
        checkStake(chog, 2, alice, 1_000_000, 1);
        checkStake(moncock, 2, alice, 1_000_000, 0);

        vm.prank(alice);
        staking.unstake(address(chog), ids2(3, 1));
        eq(staking.stakedCount(alice), 3, "after partial");
        eqAddr(chog.ownerOf(1), alice, "1 back");
        eqAddr(chog.ownerOf(3), alice, "3 back");
        checkStake(chog, 2, alice, 1_000_000, 1);
    }

    function test_UnstakeAnyTimeNoLock() public {
        vm.prank(alice);
        staking.stake(address(chog), ids1(1), 0);
        // same block
        vm.prank(alice);
        staking.unstake(address(chog), ids1(1));
        eqAddr(chog.ownerOf(1), alice, "same block");
        // years later
        vm.prank(alice);
        staking.stake(address(chog), ids1(1), 0);
        vm.warp(1_000_000 + 10 * 365 days);
        vm.prank(alice);
        staking.unstake(address(chog), ids1(1));
        eqAddr(chog.ownerOf(1), alice, "years later");
    }

    function test_EventsCarryTimestamps() public {
        vm.warp(1_234_567);
        vm.expectEmit(true, true, true, true, address(staking));
        emit SimpNftStaking.Staked(alice, address(chog), 1, 2, 1_234_567);
        vm.prank(alice);
        staking.stake(address(chog), ids1(1), 2);

        vm.warp(1_234_600);
        vm.expectEmit(true, true, true, true, address(staking));
        emit SimpNftStaking.GameSet(alice, address(chog), 1, 0, 1_234_600);
        vm.prank(alice);
        staking.setGame(address(chog), ids1(1), 0);

        vm.warp(1_240_000);
        vm.expectEmit(true, true, true, true, address(staking));
        // stakedAt is the last (re)start: setGame at 1_234_600 restarted it
        emit SimpNftStaking.Unstaked(alice, address(chog), 1, alice, 1_234_600, 1_240_000);
        vm.prank(alice);
        staking.unstake(address(chog), ids1(1));
    }

    function test_RevertWhen_NotStakerUnstakes() public {
        vm.prank(alice);
        staking.stake(address(chog), ids1(1), 0);
        vm.prank(bob);
        vm.expectRevert(SimpNftStaking.NotStaker.selector);
        staking.unstake(address(chog), ids1(1));
        vm.prank(bob);
        vm.expectRevert(SimpNftStaking.NotStaker.selector);
        staking.unstakeTo(address(chog), ids1(1), bob);
        // a batch with one foreign id reverts as a whole
        vm.prank(bob);
        staking.stake(address(chog), ids1(11), 0);
        vm.prank(bob);
        vm.expectRevert(SimpNftStaking.NotStaker.selector);
        staking.unstake(address(chog), ids2(11, 1));
        checkStake(chog, 11, bob, 1_000_000, 0);
    }

    function test_RevertWhen_UnstakeNotStakedOrDuplicate() public {
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.NotStaker.selector);
        staking.unstake(address(chog), ids1(1));
        vm.prank(alice);
        staking.stake(address(chog), ids1(1), 0);
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.NotStaker.selector);
        staking.unstake(address(chog), ids2(1, 1));
    }

    function test_RevertWhen_CollectionNotAllowed() public {
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.CollectionNotAllowed.selector);
        staking.stake(address(outsider), ids1(1), 0);
        eqAddr(outsider.ownerOf(1), alice, "kept");
    }

    function test_RevertWhen_BadGameOrEmptyBatch() public {
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.BadGame.selector);
        staking.stake(address(chog), ids1(1), 3);
        uint256[] memory none = new uint256[](0);
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.EmptyBatch.selector);
        staking.stake(address(chog), none, 0);
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.EmptyBatch.selector);
        staking.unstake(address(chog), none);
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.EmptyBatch.selector);
        staking.setGame(address(chog), none, 0);
    }

    function test_RevertWhen_StakingSomeoneElsesToken() public {
        // bob owns 11; alice has no approval over it
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.NotTokenOwner.selector);
        staking.stake(address(chog), ids1(11), 0);
        // even an approved operator cannot stake on the owner's behalf: only the owner can stake
        vm.prank(bob);
        chog.setApprovalForAll(alice, true);
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.NotTokenOwner.selector);
        staking.stake(address(chog), ids1(11), 0);
        checkStake(chog, 11, address(0), 0, 0);
        eqAddr(chog.ownerOf(11), bob, "bob keeps it");
    }

    function test_RevertWhen_StakeDuplicateIdInBatch() public {
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.AlreadyStaked.selector);
        staking.stake(address(chog), ids2(1, 1), 0);
        vm.prank(alice);
        staking.stake(address(chog), ids1(1), 0);
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.AlreadyStaked.selector);
        staking.stake(address(chog), ids1(1), 0);
    }

    function test_SetGame() public {
        vm.prank(alice);
        staking.stake(address(chog), ids2(1, 2), 0);
        vm.warp(1_000_100);
        vm.prank(alice);
        staking.setGame(address(chog), ids2(1, 2), 2);
        checkStake(chog, 1, alice, 1_000_100, 2); // since restarts: time belongs to the new game
        checkStake(chog, 2, alice, 1_000_100, 2);

        vm.prank(bob);
        vm.expectRevert(SimpNftStaking.NotStaker.selector);
        staking.setGame(address(chog), ids1(1), 1);
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.BadGame.selector);
        staking.setGame(address(chog), ids1(1), 3);
    }

    // ───────────── unsolicited transfers ─────────────
    function test_RevertWhen_UnsolicitedSafeTransfer() public {
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.UnsolicitedTransfer.selector);
        chog.safeTransferFrom(alice, address(staking), 1);
        eqAddr(chog.ownerOf(1), alice, "kept");

        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.UnsolicitedTransfer.selector);
        outsider.safeTransferFrom(alice, address(staking), 1);
    }

    function test_RevertWhen_HookCalledDirectly() public {
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.UnsolicitedTransfer.selector);
        staking.onERC721Received(address(staking), alice, 1, "");
        vm.prank(address(chog));
        vm.expectRevert(SimpNftStaking.UnsolicitedTransfer.selector);
        staking.onERC721Received(address(staking), alice, 1, "");
    }

    function test_PlainTransferIsNeverCredited() public {
        vm.prank(alice);
        chog.transferFrom(alice, address(staking), 1);
        eqAddr(chog.ownerOf(1), address(staking), "held");
        checkStake(chog, 1, address(0), 0, 0);
        eq(staking.stakedCount(alice), 0, "no count");
        // nobody can claim it: not the sender, not anyone else
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.NotStaker.selector);
        staking.unstake(address(chog), ids1(1));
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.NotTokenOwner.selector);
        staking.stake(address(chog), ids1(1), 0);
    }

    // ───────────── receiver-contract case ─────────────
    function test_ContractStakerWithoutHookUsesUnstakeTo() public {
        NoReceiverStaker w = new NoReceiverStaker(staking, chog);
        chog.mint(address(w), 50);
        w.stake(ids1(50), 1);
        checkStake(chog, 50, address(w), 1_000_000, 1);

        vm.expectRevert(MockERC721.NonReceiver.selector);
        w.unstake(ids1(50));
        checkStake(chog, 50, address(w), 1_000_000, 1); // still staked, nothing lost

        w.unstakeTo(ids1(50), carol);
        eqAddr(chog.ownerOf(50), carol, "rescued to recipient");
        eq(staking.stakedCount(address(w)), 0, "count");
    }

    function test_RevertWhen_UnstakeToSelf() public {
        vm.prank(alice);
        staking.stake(address(chog), ids1(1), 0);
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.UnsolicitedTransfer.selector);
        staking.unstakeTo(address(chog), ids1(1), address(staking));
        checkStake(chog, 1, alice, 1_000_000, 0); // record survives
    }

    function test_RevertWhen_UnstakeToZero() public {
        vm.prank(alice);
        staking.stake(address(chog), ids1(1), 0);
        vm.prank(alice);
        vm.expectRevert(SimpNftStaking.ZeroAddress.selector);
        staking.unstakeTo(address(chog), ids1(1), address(0));
    }

    // ───────────── reentrancy ─────────────
    function _reentrancyCase(uint8 mode) internal {
        ReentrantStaker r = new ReentrantStaker(staking, chog);
        chog.mint(address(r), 60);
        chog.mint(address(r), 61);
        r.stake(ids2(60, 61));
        r.attack(ids1(60), 61, mode);
        isTrue(r.attempted(), "hook ran");
        require(r.caught() == SimpNftStaking.Reentrancy.selector, "reentrancy error");
        eqAddr(chog.ownerOf(60), address(r), "60 returned");
        checkStake(chog, 61, address(r), 1_000_000, 0); // untouched
        eq(staking.stakedCount(address(r)), 1, "count");
    }

    function test_ReentrancyBlocked_Unstake() public {
        _reentrancyCase(0);
    }

    function test_ReentrancyBlocked_Stake() public {
        _reentrancyCase(1);
    }

    function test_ReentrancyBlocked_SetGame() public {
        _reentrancyCase(2);
    }

    function test_ReentrancyBlocked_UnstakeTo() public {
        _reentrancyCase(3);
    }

    // ───────────── accounting invariant (stateful fuzz) ─────────────
    /// Runs a random sequence of stake / unstake / unstakeTo / setGame calls by
    /// three actors over two collections and checks after every step that
    /// every recorded token is held by the contract, every token the contract
    /// holds has a staker, and per-staker counts match the records.
    function testFuzz_AccountingInvariant(uint256 seed) public {
        address[3] memory actors = [alice, bob, carol];
        MockERC721[2] memory cols = [chog, moncock];
        for (uint256 i = 21; i <= 26; ++i) {
            chog.mint(carol, i);
            moncock.mint(carol, i);
        }
        vm.prank(carol);
        chog.setApprovalForAll(address(staking), true);
        vm.prank(carol);
        moncock.setApprovalForAll(address(staking), true);

        uint256 ok;
        for (uint256 step; step < 40; ++step) {
            if (_randomOp(seed, step, actors, cols)) ok++;
            _checkInvariant(actors, cols);
        }
        // the fuzzer should land real state changes, not just reverts
        isTrue(ok > 0, "vacuous run");
    }

    function _randomOp(uint256 seed, uint256 step, address[3] memory actors, MockERC721[2] memory cols)
        internal
        returns (bool)
    {
        MockERC721 col = cols[bound(rand(seed, step, 2), 0, 1)];
        address c = address(col);
        uint256[] memory one = ids1(_pickId(rand(seed, step, 3)));
        uint256 op = bound(rand(seed, step, 4), 0, 3);
        uint8 game = uint8(bound(rand(seed, step, 5), 0, 2));
        address to = actors[bound(rand(seed, step, 6), 0, 2)];
        // 3 times in 4 the caller is the party that may act (token owner for
        // stake, recorded staker otherwise); else a random actor, to exercise
        // the unauthorised paths too.
        address who = actors[bound(rand(seed, step, 1), 0, 2)];
        if (rand(seed, step, 7) % 4 != 0) {
            address legit;
            if (op == 0) legit = col.ownerOf(one[0]);
            else (legit,,) = staking.stakeOf(c, one[0]);
            if (legit != address(0) && legit != address(staking)) who = legit;
        }
        vm.prank(who);
        if (op == 0) {
            try staking.stake(c, one, game) { return true; } catch { return false; }
        } else if (op == 1) {
            try staking.unstake(c, one) { return true; } catch { return false; }
        } else if (op == 2) {
            try staking.unstakeTo(c, one, to) { return true; } catch { return false; }
        } else {
            try staking.setGame(c, one, game) { return true; } catch { return false; }
        }
    }

    function _pickId(uint256 r) internal pure returns (uint256) {
        uint256 k = r % 16; // 1..5, 11..15, 21..26
        if (k < 5) return k + 1;
        if (k < 10) return k + 6;
        return k + 11;
    }

    function _checkInvariant(address[3] memory actors, MockERC721[2] memory cols) internal view {
        uint256[3] memory total;
        for (uint256 ci; ci < 2; ++ci) {
            uint256[3] memory per;
            for (uint256 k; k < 16; ++k) {
                uint256 id = _pickId(k);
                (address s,,) = staking.stakeOf(address(cols[ci]), id);
                address o = cols[ci].ownerOf(id);
                if (s != address(0)) eqAddr(o, address(staking), "staked but not held");
                if (o == address(staking)) isTrue(s != address(0), "held but no staker");
                for (uint256 a; a < 3; ++a) {
                    if (s == actors[a]) per[a]++;
                }
            }
            for (uint256 a; a < 3; ++a) {
                eq(staking.stakedCountIn(address(cols[ci]), actors[a]), per[a], "countIn");
                total[a] += per[a];
            }
        }
        for (uint256 a; a < 3; ++a) {
            eq(staking.stakedCount(actors[a]), total[a], "count");
        }
    }
}
