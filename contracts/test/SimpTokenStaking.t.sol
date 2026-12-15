// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SimpTokenStaking} from "../src/SimpTokenStaking.sol";
import {StakingTestBase} from "./utils/StakingTestBase.sol";

/// Standard ERC-20 returning bool. Subclasses tweak behaviour.
contract MockERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public totalSupply;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        totalSupply += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external virtual returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external virtual returns (bool) {
        _spend(from, amount);
        _move(from, to, amount);
        return true;
    }

    function _spend(address from, uint256 amount) internal {
        uint256 a = allowance[from][msg.sender];
        require(a >= amount, "allowance");
        if (a != type(uint256).max) allowance[from][msg.sender] = a - amount;
    }

    function _move(address from, address to, uint256 amount) internal virtual {
        require(balanceOf[from] >= amount, "balance");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
    }
}

/// Burns 1% of every transfer (recipient gets 99%).
contract MockFeeERC20 is MockERC20 {
    function _move(address from, address to, uint256 amount) internal override {
        require(balanceOf[from] >= amount, "balance");
        uint256 fee = amount / 100;
        balanceOf[from] -= amount;
        balanceOf[to] += amount - fee;
        totalSupply -= fee;
    }
}

/// USDT-style: transfer / transferFrom return nothing and revert on failure.
contract MockNoReturnERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external {
        allowance[msg.sender][spender] = amount;
    }

    function transfer(address to, uint256 amount) external {
        require(balanceOf[msg.sender] >= amount, "balance");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
    }

    function transferFrom(address from, address to, uint256 amount) external {
        require(allowance[from][msg.sender] >= amount, "allowance");
        require(balanceOf[from] >= amount, "balance");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
    }
}

/// Returns false instead of reverting, without moving anything.
contract MockFalseERC20 is MockERC20 {
    function transfer(address, uint256) external pure override returns (bool) {
        return false;
    }

    function transferFrom(address, address, uint256) external pure override returns (bool) {
        return false;
    }
}

interface ITokenHooks {
    function tokensToSend(address from, address to, uint256 amount) external;
    function tokensReceived(address from, address to, uint256 amount) external;
}

/// ERC-777-style: calls the sender's hook before moving funds and the
/// recipient's hook after.
contract MockHookERC20 is MockERC20 {
    mapping(address => address) public hookOf;

    function setHook(address h) external {
        hookOf[msg.sender] = h;
    }

    function transfer(address to, uint256 amount) external override returns (bool) {
        _hooked(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external override returns (bool) {
        _spend(from, amount);
        _hooked(from, to, amount);
        return true;
    }

    function _hooked(address from, address to, uint256 amount) internal {
        if (hookOf[from] != address(0)) ITokenHooks(hookOf[from]).tokensToSend(from, to, amount);
        _move(from, to, amount);
        if (hookOf[to] != address(0)) ITokenHooks(hookOf[to]).tokensReceived(from, to, amount);
    }
}

/// Tries to re-enter the staking contract from the token hooks. Without a
/// guard, re-entering `stake` from `tokensToSend` would double-count the
/// balance delta.
contract HookAttacker is ITokenHooks {
    SimpTokenStaking public immutable staking;
    MockHookERC20 public immutable tok;
    uint256 public innerAmount;
    bytes4 public caught;
    bool public attempted;
    bool public armed;

    constructor(SimpTokenStaking s, MockHookERC20 t) {
        staking = s;
        tok = t;
        t.setHook(address(this));
        t.approve(address(s), type(uint256).max);
    }

    function stake(uint256 amount, uint256 inner, bool arm) external {
        innerAmount = inner;
        armed = arm;
        staking.stake(amount);
    }

    function unstake(uint256 amount, uint256 inner, bool arm) external {
        innerAmount = inner;
        armed = arm;
        staking.unstake(amount);
    }

    function tokensToSend(address, address to, uint256) external {
        if (armed && to == address(staking) && !attempted) {
            attempted = true;
            try staking.stake(innerAmount) {} catch (bytes memory r) { caught = bytes4(r); }
        }
    }

    function tokensReceived(address from, address, uint256) external {
        if (armed && from == address(staking) && !attempted) {
            attempted = true;
            try staking.unstake(innerAmount) {} catch (bytes memory r) { caught = bytes4(r); }
        }
    }
}

contract SimpTokenStakingTest is StakingTestBase {
    uint256 constant E = 1_000_000e18; // entryAmount for an 18-decimals token

    MockERC20 tok;
    SimpTokenStaking staking;

    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    address carol = address(0xCA201);

    function setUp() public {
        tok = new MockERC20();
        staking = new SimpTokenStaking(address(tok), E);
        _fund(tok, address(staking), alice, 100 * E);
        _fund(tok, address(staking), bob, 100 * E);
        _fund(tok, address(staking), carol, 100 * E);
        vm.warp(1_000_000);
    }

    function _fund(MockERC20 t, address spender, address who, uint256 amt) internal {
        t.mint(who, amt);
        vm.prank(who);
        t.approve(spender, type(uint256).max);
    }

    // ───────────── constructor ─────────────
    function test_Constructor() public view {
        eqAddr(address(staking.token()), address(tok), "token");
        eq(staking.entryAmount(), E, "entry");
    }

    function test_RevertWhen_ConstructorBadInput() public {
        vm.expectRevert(SimpTokenStaking.ZeroAddress.selector);
        new SimpTokenStaking(address(0), E);
        vm.expectRevert(SimpTokenStaking.NotAContract.selector);
        new SimpTokenStaking(address(0xBEEF), E);
        vm.expectRevert(SimpTokenStaking.ZeroEntryAmount.selector);
        new SimpTokenStaking(address(tok), 0);
    }

    // ───────────── stake / unstake ─────────────
    function test_StakeUnstakeRoundTrip() public {
        vm.prank(alice);
        staking.stake(3 * E);
        eq(staking.stakedOf(alice), 3 * E, "staked");
        eq(staking.totalStaked(), 3 * E, "total");
        eq(tok.balanceOf(address(staking)), 3 * E, "held");
        eq(tok.balanceOf(alice), 97 * E, "alice bal");

        vm.prank(alice);
        staking.unstake(3 * E);
        eq(staking.stakedOf(alice), 0, "staked after");
        eq(staking.totalStaked(), 0, "total after");
        eq(tok.balanceOf(alice), 100 * E, "alice whole");
        eq(staking.since(alice), 0, "since reset");
    }

    function test_UnstakeAnyTimeAnyAmount() public {
        vm.prank(alice);
        staking.stake(5 * E);
        vm.prank(alice);
        staking.unstake(1); // 1 wei, same block
        vm.warp(1_000_000 + 5 * 365 days);
        vm.prank(alice);
        staking.unstake(5 * E - 1);
        eq(staking.stakedOf(alice), 0, "drained");
        eq(tok.balanceOf(alice), 100 * E, "whole");
    }

    function test_StakesAreIsolatedPerAccount() public {
        vm.prank(alice);
        staking.stake(2 * E);
        vm.prank(bob);
        staking.stake(E);
        vm.prank(bob);
        vm.expectRevert(SimpTokenStaking.InsufficientStake.selector);
        staking.unstake(2 * E);
        vm.prank(carol);
        vm.expectRevert(SimpTokenStaking.InsufficientStake.selector);
        staking.unstake(1);
        eq(staking.totalStaked(), 3 * E, "total");
    }

    function test_RevertWhen_ZeroOrOverUnstake() public {
        vm.prank(alice);
        vm.expectRevert(SimpTokenStaking.ZeroAmount.selector);
        staking.stake(0);
        vm.prank(alice);
        vm.expectRevert(SimpTokenStaking.ZeroAmount.selector);
        staking.unstake(0);
        vm.prank(alice);
        staking.stake(E);
        vm.prank(alice);
        vm.expectRevert(SimpTokenStaking.InsufficientStake.selector);
        staking.unstake(E + 1);
    }

    function test_DirectTransferIsNeverCredited() public {
        vm.prank(alice);
        tok.transfer(address(staking), 7 * E);
        eq(staking.stakedOf(alice), 0, "not credited");
        eq(staking.totalStaked(), 0, "total");
        vm.prank(alice);
        vm.expectRevert(SimpTokenStaking.InsufficientStake.selector);
        staking.unstake(1);
        // a later real stake credits only its own delta
        vm.prank(bob);
        staking.stake(E);
        eq(staking.stakedOf(bob), E, "bob exact");
    }

    // ───────────── since / entries ─────────────
    function test_SinceSemantics() public {
        vm.prank(alice);
        staking.stake(E / 2);
        eq(staking.since(alice), 0, "below entry");

        vm.warp(2_000_000);
        vm.prank(alice);
        staking.stake(E / 2); // exactly E: crosses
        eq(staking.since(alice), 2_000_000, "crossed at E");

        vm.warp(3_000_000);
        vm.prank(alice);
        staking.stake(5 * E);
        eq(staking.since(alice), 2_000_000, "topping up keeps since");

        vm.warp(4_000_000);
        vm.prank(alice);
        staking.unstake(5 * E); // back to exactly E
        eq(staking.since(alice), 2_000_000, "partial unstake at/above E keeps since");

        vm.warp(5_000_000);
        vm.prank(alice);
        staking.unstake(1); // E - 1
        eq(staking.since(alice), 0, "dropping below resets");

        vm.warp(6_000_000);
        vm.prank(alice);
        staking.stake(1);
        eq(staking.since(alice), 6_000_000, "re-crossing restarts");
    }

    function test_SinceWhenFirstStakeIsAboveEntry() public {
        vm.prank(alice);
        staking.stake(10 * E);
        eq(staking.since(alice), 1_000_000, "first stake crosses");
    }

    function test_Entries() public {
        eq(staking.entries(alice), 0, "none");
        vm.prank(alice);
        staking.stake(E - 1);
        eq(staking.entries(alice), 0, "just below");
        vm.prank(alice);
        staking.stake(1);
        eq(staking.entries(alice), 1, "exactly one");
        vm.prank(alice);
        staking.stake(E + E / 2);
        eq(staking.entries(alice), 2, "2.5 rounds down");
        vm.prank(alice);
        staking.stake(47 * E + E / 2);
        eq(staking.entries(alice), 50, "fifty");
    }

    function test_EventsCarryTimestamps() public {
        vm.warp(1_234_567);
        vm.expectEmit(true, true, true, true, address(staking));
        emit SimpTokenStaking.Staked(alice, 2 * E, 2 * E, 2 * E, 1_234_567, 1_234_567);
        vm.prank(alice);
        staking.stake(2 * E);

        vm.warp(1_300_000);
        vm.expectEmit(true, true, true, true, address(staking));
        emit SimpTokenStaking.Unstaked(alice, E / 2, 2 * E - E / 2, 1_234_567, 1_300_000);
        vm.prank(alice);
        staking.unstake(E / 2);

        vm.warp(1_400_000);
        vm.expectEmit(true, true, true, true, address(staking));
        emit SimpTokenStaking.Unstaked(alice, E, E / 2, 0, 1_400_000);
        vm.prank(alice);
        staking.unstake(E);
    }

    // ───────────── entrySeconds ─────────────
    function test_EntrySecondsAccruesWholeEntriesOnly() public {
        eq(staking.entrySeconds(alice), 0, "nothing yet");
        vm.prank(alice);
        staking.stake(E - 1); // 0 entries
        vm.warp(1_000_000 + 1 days);
        eq(staking.entrySeconds(alice), 0, "below entry earns nothing");

        vm.prank(alice);
        staking.stake(1); // exactly 1 entry from now
        vm.warp(1_000_000 + 2 days);
        eq(staking.entrySeconds(alice), 1 days, "1 entry x 1 day");

        vm.prank(alice);
        staking.stake(2 * E + E / 2); // 3.5E -> 3 entries
        vm.warp(1_000_000 + 3 days);
        eq(staking.entrySeconds(alice), 1 days + 3 * 1 days, "then 3 entries x 1 day");
        eq(staking.entrySeconds(bob), 0, "bob untouched");
    }

    function test_EntrySecondsAcrossPartialUnstake() public {
        vm.prank(alice);
        staking.stake(5 * E); // 5 entries at t0
        vm.warp(1_000_000 + 10 hours);
        vm.prank(alice);
        staking.unstake(2 * E); // 3 entries from here
        eq(staking.entrySeconds(alice), 5 * 10 hours, "accrued at unstake");
        vm.warp(1_000_000 + 20 hours);
        eq(staking.entrySeconds(alice), 5 * 10 hours + 3 * 10 hours, "3 entries afterwards");

        vm.prank(alice);
        staking.unstake(2 * E + 1); // E - 1 left: 0 entries
        vm.warp(1_000_000 + 100 hours);
        uint256 frozen = 5 * 10 hours + 3 * 10 hours;
        eq(staking.entrySeconds(alice), frozen, "no accrual below entry");

        vm.prank(alice);
        staking.unstake(E - 1); // fully out
        vm.warp(1_000_000 + 200 hours);
        eq(staking.entrySeconds(alice), frozen, "accrued total is kept after exit");

        vm.prank(alice);
        staking.stake(E); // back in
        vm.warp(1_000_000 + 201 hours);
        eq(staking.entrySeconds(alice), frozen + 1 hours, "resumes on re-entry");
    }

    function test_EntrySecondsSameBlockStakeUnstakeEarnsNothing() public {
        vm.prank(alice);
        staking.stake(100 * E);
        vm.prank(alice);
        staking.unstake(100 * E);
        vm.warp(1_000_000 + 30 days);
        eq(staking.entrySeconds(alice), 0, "flash stake earns 0");
    }

    // ───────────── unstakeTo ─────────────
    function test_UnstakeToRecipient() public {
        vm.prank(alice);
        staking.stake(3 * E);
        vm.warp(1_000_500);
        vm.expectEmit(true, true, true, true, address(staking));
        emit SimpTokenStaking.Unstaked(alice, E, 2 * E, 1_000_000, 1_000_500);
        vm.prank(alice);
        staking.unstakeTo(E, carol);
        eq(staking.stakedOf(alice), 2 * E, "alice debited");
        eq(staking.stakedOf(carol), 0, "carol not credited a stake");
        eq(tok.balanceOf(carol), 101 * E, "carol got the tokens");
        eq(tok.balanceOf(alice), 97 * E, "alice wallet unchanged");
        eq(staking.totalStaked(), 2 * E, "total");
    }

    function test_RevertWhen_UnstakeToZeroRecipient() public {
        vm.prank(alice);
        staking.stake(E);
        vm.prank(alice);
        vm.expectRevert(SimpTokenStaking.ZeroAddress.selector);
        staking.unstakeTo(E, address(0));
        eq(staking.stakedOf(alice), E, "untouched");
    }

    function test_RevertWhen_UnstakeToByNonStaker() public {
        vm.prank(alice);
        staking.stake(2 * E);
        // bob has no stake: he can only ever spend his own (zero) balance
        vm.prank(bob);
        vm.expectRevert(SimpTokenStaking.InsufficientStake.selector);
        staking.unstakeTo(1, bob);
        vm.prank(bob);
        vm.expectRevert(SimpTokenStaking.ZeroAmount.selector);
        staking.unstakeTo(0, bob);
        // bob's own stake never unlocks alice's
        vm.prank(bob);
        staking.stake(E);
        vm.prank(bob);
        vm.expectRevert(SimpTokenStaking.InsufficientStake.selector);
        staking.unstakeTo(E + 1, bob);
        eq(staking.stakedOf(alice), 2 * E, "alice intact");
    }

    // ───────────── odd tokens ─────────────
    function test_FeeOnTransferCreditsReceivedOnly() public {
        MockFeeERC20 fee = new MockFeeERC20();
        SimpTokenStaking s = new SimpTokenStaking(address(fee), E);
        _fund(fee, address(s), alice, 10 * E);

        vm.expectEmit(true, true, true, true, address(s));
        emit SimpTokenStaking.Staked(alice, E, E - E / 100, E - E / 100, 0, 1_000_000);
        vm.prank(alice);
        s.stake(E); // nominal exactly one entry, 1% burned
        eq(s.stakedOf(alice), E - E / 100, "credited received");
        eq(s.entries(alice), 0, "no entry");
        eq(s.since(alice), 0, "did not cross");
        eq(fee.balanceOf(address(s)), s.totalStaked(), "backed");

        uint256 all = s.stakedOf(alice);
        vm.prank(alice);
        s.unstake(all);
        eq(fee.balanceOf(address(s)), 0, "drained");
        eq(s.totalStaked(), 0, "total");
    }

    function test_NoReturnValueToken() public {
        MockNoReturnERC20 nr = new MockNoReturnERC20();
        SimpTokenStaking s = new SimpTokenStaking(address(nr), E);
        nr.mint(alice, 3 * E);
        vm.prank(alice);
        nr.approve(address(s), type(uint256).max);

        vm.prank(alice);
        s.stake(2 * E);
        eq(s.stakedOf(alice), 2 * E, "staked");
        vm.prank(alice);
        s.unstake(2 * E);
        eq(nr.balanceOf(alice), 3 * E, "returned");

        // a failing transferFrom (balance too low) surfaces as TransferFailed
        vm.prank(alice);
        vm.expectRevert(SimpTokenStaking.TransferFailed.selector);
        s.stake(4 * E);
    }

    function test_RevertWhen_TokenReturnsFalse() public {
        MockFalseERC20 f = new MockFalseERC20();
        SimpTokenStaking s = new SimpTokenStaking(address(f), E);
        _fund(f, address(s), alice, 3 * E);
        vm.prank(alice);
        vm.expectRevert(SimpTokenStaking.TransferFailed.selector);
        s.stake(E);
    }

    function test_RevertWhen_NoAllowance() public {
        tok.mint(address(0xD00D), E);
        vm.prank(address(0xD00D));
        vm.expectRevert(SimpTokenStaking.TransferFailed.selector);
        staking.stake(E);
    }

    // ───────────── reentrancy (ERC-777-style hooks) ─────────────
    function test_ReentrancyBlocked_StakeFromSendHook() public {
        MockHookERC20 h = new MockHookERC20();
        SimpTokenStaking s = new SimpTokenStaking(address(h), E);
        HookAttacker atk = new HookAttacker(s, h);
        h.mint(address(atk), 10 * E);

        atk.stake(2 * E, 3 * E, true);
        isTrue(atk.attempted(), "hook ran");
        require(atk.caught() == SimpTokenStaking.Reentrancy.selector, "reentrancy error");
        // unguarded, the outer delta would include the inner 3E and credit 2E + 3E + 3E
        eq(s.stakedOf(address(atk)), 2 * E, "credited once");
        eq(s.totalStaked(), 2 * E, "total");
        eq(h.balanceOf(address(s)), 2 * E, "held");
    }

    function test_ReentrancyBlocked_UnstakeFromReceiveHook() public {
        MockHookERC20 h = new MockHookERC20();
        SimpTokenStaking s = new SimpTokenStaking(address(h), E);
        HookAttacker atk = new HookAttacker(s, h);
        h.mint(address(atk), 10 * E);
        atk.stake(4 * E, 0, false);

        atk.unstake(E, E, true);
        isTrue(atk.attempted(), "hook ran");
        require(atk.caught() == SimpTokenStaking.Reentrancy.selector, "reentrancy error");
        eq(s.stakedOf(address(atk)), 3 * E, "one unstake only");
        eq(h.balanceOf(address(s)), 3 * E, "held");
    }

    // ───────────── accounting invariant (stateful fuzz) ─────────────
    function testFuzz_AccountingInvariant_Standard(uint256 seed) public {
        _runInvariant(tok, staking, seed);
    }

    function testFuzz_AccountingInvariant_FeeOnTransfer(uint256 seed) public {
        MockFeeERC20 fee = new MockFeeERC20();
        SimpTokenStaking s = new SimpTokenStaking(address(fee), E);
        _fund(fee, address(s), alice, 100 * E);
        _fund(fee, address(s), bob, 100 * E);
        _fund(fee, address(s), carol, 100 * E);
        _runInvariant(fee, s, seed);
    }

    /// Random stake / unstake / direct-donation sequence by three actors.
    /// After every step: balance >= totalStaked, totalStaked == sum of stakes,
    /// entries == stake / E, since != 0 exactly when stake >= E, and
    /// entrySeconds equals an independently integrated sum of entries x dt.
    function _runInvariant(MockERC20 t, SimpTokenStaking s, uint256 seed) internal {
        address[3] memory actors = [alice, bob, carol];
        uint256[3] memory model; // expected entrySeconds, integrated independently
        uint256 ok;
        for (uint256 step; step < 50; ++step) {
            address who = actors[bound(rand(seed, step, 1), 0, 2)];
            uint256 op = bound(rand(seed, step, 2), 0, 9);
            uint256 r = rand(seed, step, 3);
            uint256 dt = bound(rand(seed, step, 4), 0, 1 days);
            for (uint256 a; a < 3; ++a) {
                model[a] += (s.stakedOf(actors[a]) / E) * dt;
            }
            vm.warp(block.timestamp + dt);
            if (op < 5) {
                uint256 amt = bound(r, 1, 3 * E);
                if (amt > t.balanceOf(who)) amt = t.balanceOf(who);
                vm.prank(who);
                try s.stake(amt) { ok++; } catch {}
            } else if (op < 9) {
                uint256 st = s.stakedOf(who);
                uint256 amt = st == 0 ? 1 : bound(r, 1, st);
                vm.prank(who);
                try s.unstake(amt) { ok++; } catch {}
            } else {
                uint256 amt = bound(r, 0, E / 10);
                if (amt <= t.balanceOf(who)) {
                    vm.prank(who);
                    t.transfer(address(s), amt);
                }
            }

            uint256 sum;
            for (uint256 a; a < 3; ++a) {
                uint256 st = s.stakedOf(actors[a]);
                sum += st;
                eq(s.entries(actors[a]), st / E, "entries");
                isTrue((s.since(actors[a]) != 0) == (st >= E), "since iff >= entry");
                eq(s.entrySeconds(actors[a]), model[a], "entrySeconds == integral of entries dt");
            }
            eq(s.totalStaked(), sum, "total == sum");
            isTrue(t.balanceOf(address(s)) >= s.totalStaked(), "under-backed");
        }
        isTrue(ok > 0, "vacuous run");
    }
}
