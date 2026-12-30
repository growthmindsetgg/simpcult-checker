// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SimpNftStaking} from "../../src/SimpNftStaking.sol";
import {SimpTokenStaking} from "../../src/SimpTokenStaking.sol";

/// Cheatcodes this suite needs (forge-std is not installed in this repo).
interface ForkVm {
    function envOr(string calldata name, address defaultValue) external view returns (address);
    function prank(address) external;
    function startPrank(address) external;
    function stopPrank() external;
    function warp(uint256) external;
    function mockCall(address, bytes calldata, bytes calldata) external;
}

interface IERC721Fork {
    function ownerOf(uint256) external view returns (address);
    function setApprovalForAll(address, bool) external;
}

interface IERC20Fork {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
}

/// Stakes and unstakes the REAL Monad mainnet collections and tokens on a
/// local fork, through the site's staking contracts. Nothing is deployed
/// on-chain and no key is used: holders are impersonated on the fork only.
///
/// Skipped unless run against a Monad mainnet fork:
///   CHOG_HOLDER=0x.. MONCOCK_HOLDER=0x.. MOLANDAK_HOLDER=0x.. forge test --fork-url monad \
///     --fork-block-number <block> --match-path test/fork/StakingFork.t.sol \
///     --skip SimpDAO --skip script
/// Token holders must each hold at least 1M tokens at that block.
contract StakingForkTest {
    ForkVm internal constant vm = ForkVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    // Verified on Monad mainnet (chain 143); see src/lib/staking/config.ts.
    address constant CHOG = 0xc96d31F8626c6D03Fae5dCD3d61e3FB9F4a73763;
    address constant SKRUMPEYS = 0xB0DAD798C80e40Dd6b8E8545074C6a5B7B97D2c0;
    address constant R3TARDS = 0x200723A706de0013316E5cd8EBa2b3f53DD90c29;
    address constant SQUAD = 0x818030837E8350ba63E64d7dC01A547fA73c8279;
    address constant SQUAD_VALIDATOR = 0x721C008fdff27BF06E7E123956E2Fe03B63342e3;
    address constant CHOG_TOKEN = 0x350035555E10d9AfAF1566AaebfCeD5BA6C27777;
    address constant MONCOCK = 0x405b6330e213DED490240CbcDD64790806827777;
    address constant MOLANDAK = 0x7B2728c04aD436153285702e969e6EfAc3a97777;

    uint256 constant ONE_M = 1_000_000 ether;

    bool internal on;

    function setUp() public {
        // runs only on a Monad mainnet fork; a normal `forge test` skips it
        on = block.chainid == 143;
    }

    // ───────────────────────── NFTs ─────────────────────────

    function test_fork_nftRoundTrip() public {
        if (!on) return;
        address[] memory cols = new address[](3);
        cols[0] = CHOG;
        cols[1] = SKRUMPEYS;
        cols[2] = R3TARDS;
        SimpNftStaking st = new SimpNftStaking(cols);
        for (uint256 i; i < cols.length; ++i) {
            _nftRoundTrip(st, cols[i]);
        }
    }

    /// The 10k Squad's collection asks a transfer validator (ERC721-C) and only lets listed contracts
    /// move its NFTs. Until its team lists the staking contract a stake is refused; once listed, both
    /// ways work. It has to stay listed: taking an NFT out asks the same validator.
    function test_fork_squadNeedsItsTeamsApproval() public {
        if (!on) return;
        address[] memory cols = new address[](1);
        cols[0] = SQUAD;
        SimpNftStaking st = new SimpNftStaking(cols);

        uint256[] memory ids = new uint256[](1);
        ids[0] = _firstOwnedId(SQUAD);
        address holder = IERC721Fork(SQUAD).ownerOf(ids[0]);
        vm.startPrank(holder);
        IERC721Fork(SQUAD).setApprovalForAll(address(st), true);
        (bool staked,) = address(st).call(abi.encodeCall(st.stake, (SQUAD, ids, 1)));
        vm.stopPrank();
        require(!staked, "squad: listed now, move it into test_fork_nftRoundTrip");
        require(IERC721Fork(SQUAD).ownerOf(ids[0]) == holder, "squad: a refused stake moved the nft");

        // stand in for the listing: the validator says yes
        vm.mockCall(SQUAD_VALIDATOR, abi.encodeWithSignature("validateTransfer(address,address,address)"), "");
        vm.mockCall(SQUAD_VALIDATOR, abi.encodeWithSignature("validateTransfer(address,address,address,uint256)"), "");
        _nftRoundTrip(st, SQUAD);
    }

    function _nftRoundTrip(SimpNftStaking st, address col) internal {
        uint256 id = _firstOwnedId(col);
        address holder = IERC721Fork(col).ownerOf(id);
        uint256[] memory ids = new uint256[](1);
        ids[0] = id;

        vm.startPrank(holder);
        IERC721Fork(col).setApprovalForAll(address(st), true);
        st.stake(col, ids, 1);
        vm.stopPrank();
        require(IERC721Fork(col).ownerOf(id) == address(st), "nft: not in custody after stake");
        (address staker,, uint8 game) = st.stakeOf(col, id);
        require(staker == holder && game == 1, "nft: stake record");

        vm.warp(block.timestamp + 3 days);
        vm.prank(holder);
        st.setGame(col, ids, 2);

        vm.prank(holder);
        st.unstake(col, ids);
        require(IERC721Fork(col).ownerOf(id) == holder, "nft: not returned to holder");
        (staker,,) = st.stakeOf(col, id);
        require(staker == address(0), "nft: record not cleared");
    }

    /// first token id in 1..50 owned by an account without code
    function _firstOwnedId(address col) internal view returns (uint256) {
        for (uint256 id = 1; id <= 50; ++id) {
            try IERC721Fork(col).ownerOf(id) returns (address o) {
                if (o != address(0) && o.code.length == 0) return id;
            } catch {}
        }
        revert("no EOA-held token in 1..50");
    }

    // ───────────────────────── tokens ─────────────────────────

    function test_fork_chogTokenRoundTrip() public {
        if (!on) return;
        _tokenRoundTrip(CHOG_TOKEN, vm.envOr("CHOG_HOLDER", address(0)));
    }

    function test_fork_moncockRoundTrip() public {
        if (!on) return;
        _tokenRoundTrip(MONCOCK, vm.envOr("MONCOCK_HOLDER", address(0)));
    }

    function test_fork_molandakRoundTrip() public {
        if (!on) return;
        _tokenRoundTrip(MOLANDAK, vm.envOr("MOLANDAK_HOLDER", address(0)));
    }

    function _tokenRoundTrip(address token, address holder) internal {
        require(holder != address(0), "set the *_HOLDER env var");
        uint256 before = IERC20Fork(token).balanceOf(holder);
        require(before >= ONE_M, "holder has < 1M at this block");

        SimpTokenStaking st = new SimpTokenStaking(token, ONE_M);

        vm.startPrank(holder);
        IERC20Fork(token).approve(address(st), ONE_M);
        st.stake(ONE_M);
        vm.stopPrank();

        // no fee on transfer: the contract received and credited the full 1M
        require(IERC20Fork(token).balanceOf(address(st)) == ONE_M, "token: contract balance != 1M (fee on transfer?)");
        require(IERC20Fork(token).balanceOf(holder) == before - ONE_M, "token: holder debited != 1M");

        uint256 t0 = block.timestamp;
        vm.warp(t0 + 1 days);
        require(st.entrySeconds(holder) >= 1 days, "token: entry-seconds did not accrue");

        vm.prank(holder);
        st.unstake(ONE_M);
        require(IERC20Fork(token).balanceOf(holder) == before, "token: holder not made whole on unstake");
        require(IERC20Fork(token).balanceOf(address(st)) == 0, "token: dust left in contract");
    }
}
