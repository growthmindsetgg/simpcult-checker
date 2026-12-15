// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SimpTokenStaking} from "../src/SimpTokenStaking.sol";
import {StakingTestBase} from "./utils/StakingTestBase.sol";

/// Regression tests for the adversarial review of SimpTokenStaking
/// (review-staking-contracts.md). `test_Regression_*` prove a finding is fixed;
/// `test_KnownLimitation_*` pin down documented behaviour with token types the
/// contract does not support (rebasing, silent no-op transfers, admin pause /
/// blacklist on the contract itself, ERC-777 hooks).

/// Plain ERC-20 with an admin blacklist and a global pause (USDT / USDC style).
contract XBlacklistERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => bool) public blacklisted;
    bool public paused;

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function setBlacklisted(address who, bool b) external {
        blacklisted[who] = b;
    }

    function setPaused(bool p) external {
        paused = p;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        _move(msg.sender, to, a);
        return true;
    }

    function transferFrom(address from, address to, uint256 a) external returns (bool) {
        require(allowance[from][msg.sender] >= a, "allowance");
        allowance[from][msg.sender] -= a;
        _move(from, to, a);
        return true;
    }

    function _move(address from, address to, uint256 a) internal {
        require(!paused, "paused");
        require(!blacklisted[from] && !blacklisted[to], "blacklisted");
        require(balanceOf[from] >= a, "balance");
        balanceOf[from] -= a;
        balanceOf[to] += a;
    }
}

/// transferFrom is honest; transfer returns true but moves nothing (models a
/// token that silently no-ops, e.g. "return true while paused/frozen").
contract XSilentTransferERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function transfer(address, uint256) external pure returns (bool) {
        return true;
    }

    function transferFrom(address from, address to, uint256 a) external returns (bool) {
        allowance[from][msg.sender] -= a;
        balanceOf[from] -= a;
        balanceOf[to] += a;
        return true;
    }
}

/// Share-based rebasing token: balanceOf = shares * index / 1e18.
contract XRebaseERC20 {
    mapping(address => uint256) public shares;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public index = 1e18;

    function balanceOf(address a) public view returns (uint256) {
        return shares[a] * index / 1e18;
    }

    function mint(address to, uint256 a) external {
        shares[to] += a * 1e18 / index;
    }

    function rebase(uint256 newIndex) external {
        index = newIndex;
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        _move(msg.sender, to, a);
        return true;
    }

    function transferFrom(address from, address to, uint256 a) external returns (bool) {
        require(allowance[from][msg.sender] >= a, "allowance");
        allowance[from][msg.sender] -= a;
        _move(from, to, a);
        return true;
    }

    function _move(address from, address to, uint256 a) internal {
        uint256 s = a * 1e18 / index;
        require(shares[from] >= s, "balance");
        shares[from] -= s;
        shares[to] += s;
    }
}

interface IXSendHook {
    function tokensToSend(address from, address to, uint256 a) external;
}

/// ERC-777-style token: calls the sender's registered hook before moving.
contract XHookERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => address) public hookOf;

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function setHook(address h) external {
        hookOf[msg.sender] = h;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        _move(msg.sender, to, a);
        return true;
    }

    function transferFrom(address from, address to, uint256 a) external returns (bool) {
        require(allowance[from][msg.sender] >= a, "allowance");
        allowance[from][msg.sender] -= a;
        _move(from, to, a);
        return true;
    }

    function _move(address from, address to, uint256 a) internal {
        if (hookOf[from] != address(0)) IXSendHook(hookOf[from]).tokensToSend(from, to, a);
        require(balanceOf[from] >= a, "balance");
        balanceOf[from] -= a;
        balanceOf[to] += a;
    }
}

/// Stakes `amount` but, from its own send hook, pushes `extra` more tokens
/// straight to the staking contract; the balance delta credits both.
contract XDonatingStaker is IXSendHook {
    SimpTokenStaking public immutable staking;
    XHookERC20 public immutable tok;
    uint256 public extra;
    bool internal inHook;

    constructor(SimpTokenStaking s, XHookERC20 t) {
        staking = s;
        tok = t;
        t.setHook(address(this));
        t.approve(address(s), type(uint256).max);
    }

    function go(uint256 amount, uint256 extra_) external {
        extra = extra_;
        staking.stake(amount);
    }

    function tokensToSend(address, address to, uint256) external {
        if (to == address(staking) && !inHook && extra != 0) {
            inHook = true;
            tok.transfer(address(staking), extra); // direct "unsolicited" transfer, mid-stake
            inHook = false;
        }
    }
}

contract SimpTokenStakingRegressionTest is StakingTestBase {
    uint256 constant E = 1_000_000e18;
    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    address clean = address(0xC1EA);

    // ───────── C-1 (fixed): entrySeconds cannot be back-dated by a top-up ─────────
    /// Hold 1 entry for 30 days, then borrow 99E for one block and return it.
    /// entrySeconds credits 30 days x 1 entry + 1 block x 100 entries, not the
    /// naive 100 entries x 30 days that `entries * (now - since)` would give.
    function test_Regression_BorrowForOneBlockEarnsOneBlock() public {
        XBlacklistERC20 tok = new XBlacklistERC20();
        SimpTokenStaking st = new SimpTokenStaking(address(tok), E);
        tok.mint(alice, 100 * E);
        vm.prank(alice);
        tok.approve(address(st), type(uint256).max);

        vm.warp(1_000_000);
        vm.prank(alice);
        st.stake(E); // 1 entry
        uint256 t0 = block.timestamp;

        vm.warp(t0 + 30 days);
        vm.prank(alice);
        st.stake(99 * E); // borrowed: 100 entries
        vm.warp(t0 + 30 days + 1); // one block (1 s)
        vm.prank(alice);
        st.unstake(99 * E); // returned

        uint256 earned = st.entrySeconds(alice);
        eq(earned, 30 days + 100 * 1, "30 days x 1 entry + 1 s x 100 entries");
        isTrue(earned < 2 * 30 days, "nowhere near 100 x 30 days");
        // `since` still marks the first crossing; it is NOT a points input
        eq(st.since(alice), t0, "since unchanged (documented)");
    }

    /// Same block borrow-and-return adds nothing at all.
    function test_Regression_SameBlockTopUpAddsNothing() public {
        XBlacklistERC20 tok = new XBlacklistERC20();
        SimpTokenStaking st = new SimpTokenStaking(address(tok), E);
        tok.mint(alice, 100 * E);
        vm.prank(alice);
        tok.approve(address(st), type(uint256).max);
        vm.warp(1_000_000);
        vm.prank(alice);
        st.stake(E);
        vm.warp(1_000_000 + 30 days);
        vm.prank(alice);
        st.stake(99 * E);
        vm.prank(alice);
        st.unstake(99 * E);
        eq(st.entrySeconds(alice), 30 days, "only the real entry-time");
    }

    // ───────── C-3 (fixed): unstakeTo escapes a staker blacklist ─────────
    function test_Regression_BlacklistedStakerUsesUnstakeTo() public {
        XBlacklistERC20 tok = new XBlacklistERC20();
        SimpTokenStaking st = new SimpTokenStaking(address(tok), E);
        tok.mint(alice, 5 * E);
        vm.prank(alice);
        tok.approve(address(st), type(uint256).max);
        vm.prank(alice);
        st.stake(5 * E);

        tok.setBlacklisted(alice, true);
        vm.prank(alice);
        vm.expectRevert(SimpTokenStaking.TransferFailed.selector);
        st.unstake(5 * E);
        vm.prank(alice);
        st.unstakeTo(5 * E, clean);
        eq(tok.balanceOf(clean), 5 * E, "rescued to a clean address");
        eq(st.stakedOf(alice), 0, "stake cleared");
        eq(st.totalStaked(), 0, "total");
    }

    /// If the token blacklists the staking contract itself or pauses, nobody
    /// can withdraw until the token admin lifts it: an asset-level admin power
    /// no staking contract can override. The record is never lost, and
    /// withdrawals work again as soon as the token allows transfers.
    function test_KnownLimitation_TokenPauseOrContractBlacklistBlocksUntilLifted() public {
        XBlacklistERC20 tok = new XBlacklistERC20();
        SimpTokenStaking st = new SimpTokenStaking(address(tok), E);
        tok.mint(alice, 5 * E);
        vm.prank(alice);
        tok.approve(address(st), type(uint256).max);
        vm.prank(alice);
        st.stake(5 * E);

        tok.setBlacklisted(address(st), true);
        vm.prank(alice);
        vm.expectRevert(SimpTokenStaking.TransferFailed.selector);
        st.unstakeTo(1, clean);
        tok.setBlacklisted(address(st), false);

        tok.setPaused(true);
        vm.prank(alice);
        vm.expectRevert(SimpTokenStaking.TransferFailed.selector);
        st.unstake(1);
        eq(st.stakedOf(alice), 5 * E, "record intact while blocked");

        tok.setPaused(false);
        vm.prank(alice);
        st.unstake(5 * E);
        eq(tok.balanceOf(alice), 5 * E, "withdrawn once lifted");
    }

    // ───────── C-6 (known limitation, by choice): no delta check on unstake ─────────
    /// A token whose `transfer` returns true but moves nothing debits the
    /// stake while delivering nothing. Deliberately not guarded: a balance
    /// check on unstake could make unstake revert forever with odd tokens, and
    /// "unstake any time" wins. Such tokens are unsupported.
    function test_KnownLimitation_SilentTransferDebitsWithoutDelivery() public {
        XSilentTransferERC20 tok = new XSilentTransferERC20();
        SimpTokenStaking st = new SimpTokenStaking(address(tok), E);
        tok.mint(alice, 2 * E);
        vm.prank(alice);
        tok.approve(address(st), type(uint256).max);
        vm.prank(alice);
        st.stake(2 * E);

        vm.prank(alice);
        st.unstake(2 * E); // succeeds
        eq(st.stakedOf(alice), 0, "stake debited");
        eq(tok.balanceOf(alice), 0, "nothing delivered");
        eq(tok.balanceOf(address(st)), 2 * E, "tokens orphaned");
    }

    // ───────── C-7 (known limitation): rebasing tokens unsupported ─────────
    /// After a negative rebase the last staker out is short: the full amount
    /// reverts, what is actually there can still be withdrawn.
    function test_KnownLimitation_NegativeRebaseLastUnstakerShort() public {
        XRebaseERC20 tok = new XRebaseERC20();
        SimpTokenStaking st = new SimpTokenStaking(address(tok), E);
        tok.mint(alice, 10 * E);
        tok.mint(bob, 10 * E);
        vm.prank(alice);
        tok.approve(address(st), type(uint256).max);
        vm.prank(bob);
        tok.approve(address(st), type(uint256).max);
        vm.prank(alice);
        st.stake(10 * E);
        vm.prank(bob);
        st.stake(10 * E);

        tok.rebase(0.9e18); // -10%: 18E backing 20E of records
        vm.prank(alice);
        st.unstake(10 * E);
        vm.prank(bob);
        vm.expectRevert(SimpTokenStaking.TransferFailed.selector);
        st.unstake(10 * E);
        vm.prank(bob);
        st.unstake(8 * E); // the 8E that is really there
        eq(st.stakedOf(bob), 2 * E, "2E of record is unbacked");
        eq(tok.balanceOf(address(st)), 0, "contract empty");
    }

    /// After a positive rebase the surplus belongs to nobody and stays put.
    function test_KnownLimitation_PositiveRebaseSurplusStuck() public {
        XRebaseERC20 tok = new XRebaseERC20();
        SimpTokenStaking st = new SimpTokenStaking(address(tok), E);
        tok.mint(alice, 10 * E);
        vm.prank(alice);
        tok.approve(address(st), type(uint256).max);
        vm.prank(alice);
        st.stake(10 * E);
        tok.rebase(1.5e18);
        vm.prank(alice);
        st.unstake(10 * E);
        uint256 left = tok.balanceOf(address(st)); // ~5E (share rounding)
        isTrue(left + 1e6 >= 5 * E && left <= 5 * E + 1e6, "surplus stays in the contract");
        eq(st.totalStaked(), 0, "nobody owns it");
    }

    // ───────── C-8 (known limitation): hook token can credit received > requested ─────────
    /// With an ERC-777-style sender hook, the staker can push extra tokens
    /// straight in during its own stake; the balance delta credits them to
    /// that staker (who paid for them). Indexers must use `received` /
    /// `newStake`, never `requested`.
    function test_KnownLimitation_HookDonationCreditedMidStake() public {
        XHookERC20 tok = new XHookERC20();
        SimpTokenStaking st = new SimpTokenStaking(address(tok), E);
        XDonatingStaker d = new XDonatingStaker(st, tok);
        tok.mint(address(d), 3 * E);
        vm.expectEmit(true, true, true, true, address(st));
        emit SimpTokenStaking.Staked(address(d), E, 3 * E, 3 * E, block.timestamp, block.timestamp);
        d.go(E, 2 * E);
        eq(st.stakedOf(address(d)), 3 * E, "credited 3E for a 1E request");
        eq(tok.balanceOf(address(st)), st.totalStaked(), "still exactly backed");
    }
}
