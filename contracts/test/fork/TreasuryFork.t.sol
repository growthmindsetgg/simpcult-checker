// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {TreasuryBase, MockSimpNft} from "../utils/TreasuryBase.sol";
import {SafeV141} from "../../src/treasury/ISafe.sol";
import {SimpDAO} from "../../src/SimpDAO.sol";
import {SimpTreasuryGuard} from "../../src/treasury/SimpTreasuryGuard.sol";
import {SimpNftMover} from "../../src/treasury/SimpTreasuryParts.sol";

interface ILiveNft {
    function owner() external view returns (address);
    function tokenURI(uint256) external view returns (string memory);
    function transferOwnership(address) external;
}

/// @notice The whole move against the real Simp Cult contract, the real Safe
///         contracts and the real holders, on a private copy of Monad:
///         forge test --match-path "test/fork/TreasuryFork*" --fork-url https://rpc.monad.xyz
/// @dev    The main wallet's key is not needed or known: the copy hands the
///         collection to a test wallet first.
contract TreasuryForkTest is TreasuryBase {
    address constant LIVE = 0xd8830709f8527033e03F44217aD093624997E60f;
    address constant LIVE_MAIN = 0xbb4d7477A43E26328cF4Cb811dCD6d03e6965786;
    address friend = address(0xF00D);

    modifier onlyFork() {
        if (block.chainid != 143) {
            vm.skip(true);
            return;
        }
        _;
    }

    function _holdings(address who) private view returns (uint256[] memory ids) {
        ids = new uint256[](nft.balanceOf(who));
        uint256 n;
        for (uint256 id = 1; id <= 421 && n < ids.length; ++id) {
            if (nft.explicitOwnershipOf(id).addr == who) ids[n++] = id;
        }
    }

    function _handOver(address from) private {
        uint256[] memory ids = _holdings(from);
        vm.startPrank(from);
        for (uint256 i; i < ids.length; ++i) {
            nft.transferFrom(from, main, ids[i]);
        }
        vm.stopPrank();
    }

    /// @dev Test wallet "main" takes the real main wallet's place, then opens the treasury.
    function _open() private returns (uint256[] memory ids) {
        nft = MockSimpNft(LIVE);
        // The live treasury owns the contract since 2026-12-24 and holds what has moved there.
        address owner = ILiveNft(LIVE).owner();
        _handOver(LIVE_MAIN);
        if (owner != LIVE_MAIN) _handOver(owner);
        vm.prank(owner);
        ILiveNft(LIVE).transferOwnership(main);
        ids = _holdings(main);
        assertGt(ids.length, 50);
        launch(backup, 50);
        exec(MAIN, SECOND, address(safe), 0, ""); // the two test transactions
        exec(MAIN, BACKUP, address(safe), 0, "");
    }

    function test_TheWholeMove() public onlyFork {
        uint256[] memory ids = _open();
        assertEq(nft.explicitOwnershipOf(ids[0]).startTimestamp, uint64(block.timestamp));

        // Ownership, and with it the right to change metadata and images.
        vm.prank(main);
        ILiveNft(LIVE).transferOwnership(address(safe));
        vm.prank(main);
        vm.expectRevert();
        nft.setBaseURI("ipfs://old-owner/");

        // All NFTs but 50.
        uint256 move = ids.length - 50;
        uint256[] memory out = new uint256[](move);
        for (uint256 i; i < move; ++i) {
            out[i] = ids[i];
        }
        vm.startPrank(main);
        nft.setApprovalForAll(address(mover), true);
        uint256 gasBefore = gasleft();
        mover.moveToTreasury(out, 50);
        emit log_named_uint("gas to move the NFTs", gasBefore - gasleft());
        nft.setApprovalForAll(address(mover), false);
        vm.stopPrank();
        assertEq(nft.balanceOf(main), 50);
        assertEq(nft.balanceOf(address(safe)), move);

        // Real holders vote to change the artwork; the treasury carries it out.
        vm.warp(block.timestamp + 1 hours);
        vm.prank(main);
        uint256 id = dao.propose(
            ids[ids.length - 1],
            "New artwork",
            "",
            SimpDAO.Action(SimpDAO.Kind.SetArtwork, address(0), address(0), 0, "ipfs://new/")
        );
        uint256 cast;
        for (uint256 t = 1; t <= 421 && cast < 11; ++t) {
            address holder = nft.explicitOwnershipOf(t).addr;
            if (holder == address(safe) || holder == address(0) || dao.voteOf(id, holder) != 0) continue;
            vm.prank(holder);
            dao.castVote(id, true, t);
            ++cast;
        }
        assertEq(cast, 11);
        vm.warp(block.timestamp + 3 days);
        (address target, uint256 value, bytes memory data) = dao.actionCall(id);
        execBatch(MAIN, SECOND, pair(address(dao), abi.encodeCall(dao.markExecuted, (id)), target, value, data));
        assertEq(ILiveNft(LIVE).tokenURI(1), "ipfs://new/1");

        // Out again, to a friend; and never without the main wallet.
        bytes memory give = abi.encodeCall(nft.safeTransferFrom, (address(safe), friend, out[0]));
        execFails(SECOND, BACKUP, LIVE, give, abi.encodeWithSelector(SimpTreasuryGuard.MainWalletMustSign.selector));
        exec(MAIN, BACKUP, LIVE, 0, give);
        assertEq(nft.ownerOf(out[0]), friend);
    }

    /// @notice Everything the treasury holds, against every set of signatures
    ///         that lacks either the main wallet or a second key.
    function test_NoWalletAloneMovesAnything() public onlyFork {
        uint256[] memory ids = _open();
        vm.startPrank(main);
        nft.safeTransferFrom(main, address(safe), ids[0]);
        ILiveNft(LIVE).transferOwnership(address(safe));
        vm.stopPrank();
        vm.deal(address(safe), 100 ether);

        address[] memory owners = safe.getOwners();
        Call[] memory tries = new Call[](8);
        tries[0] = Call(friend, 100 ether, "");
        tries[1] = Call(LIVE, 0, abi.encodeCall(nft.safeTransferFrom, (address(safe), friend, ids[0])));
        tries[2] = Call(LIVE, 0, abi.encodeCall(nft.setApprovalForAll, (friend, true)));
        tries[3] = Call(LIVE, 0, abi.encodeCall(ILiveNft.transferOwnership, (friend)));
        tries[4] = Call(LIVE, 0, abi.encodeCall(nft.setBaseURI, ("ipfs://stolen/")));
        tries[5] = Call(address(safe), 0, abi.encodeWithSignature("setGuard(address)", address(0)));
        tries[6] = Call(address(safe), 0, abi.encodeWithSignature("enableModule(address)", friend));
        tries[7] = Call(
            address(safe), 0, abi.encodeWithSignature("swapOwner(address,address,address)", _before(main), main, friend)
        );
        string memory uri = ILiveNft(LIVE).tokenURI(ids[0]);

        for (uint256 i; i < tries.length; ++i) {
            bytes32 hash = txHash(tries[i].to, tries[i].value, tries[i].data, 0);
            // one signature, whoever makes it and whoever sends it
            uint256[3] memory keys = [MAIN, SECOND, BACKUP];
            for (uint256 k; k < 3; ++k) {
                _refused(tries[i], sig(keys[k], hash), vm.addr(keys[k]), "one signature");
                _refused(tries[i], bytes.concat(sig(keys[k], hash), sig(keys[k], hash)), vm.addr(keys[k]), "twice");
            }
            // both new keys together, without the main wallet
            _refused(tries[i], sigs(SECOND, BACKUP, hash), second, "second and backup");
            // the main wallet only claimed: "it sent this" (v = 1), without its signature
            for (uint256 k = 1; k < 3; ++k) {
                bytes memory claimed = abi.encodePacked(uint256(uint160(main)), uint256(0), uint8(1));
                bytes memory real = sig(keys[k], hash);
                bytes memory both = main < vm.addr(keys[k]) ? bytes.concat(claimed, real) : bytes.concat(real, claimed);
                _refused(tries[i], both, vm.addr(keys[k]), "main wallet claimed");
                _refused(tries[i], both, main, "main wallet sends without signing");
            }
        }

        // Straight at the contracts, without the treasury in between.
        address[4] memory who = [main, second, backup, friend];
        for (uint256 i; i < who.length; ++i) {
            vm.startPrank(who[i]);
            vm.expectRevert();
            nft.transferFrom(address(safe), who[i], ids[0]);
            vm.expectRevert();
            nft.setBaseURI("ipfs://stolen/");
            vm.expectRevert();
            ILiveNft(LIVE).transferOwnership(who[i]);
            vm.expectRevert(SimpTreasuryGuard.OnlyTreasury.selector);
            guard.setMainWallet(who[i]);
            vm.stopPrank();
        }

        assertEq(address(safe).balance, 100 ether);
        assertEq(nft.ownerOf(ids[0]), address(safe));
        assertFalse(nft.isApprovedForAll(address(safe), friend));
        assertEq(ILiveNft(LIVE).owner(), address(safe));
        assertEq(ILiveNft(LIVE).tokenURI(ids[0]), uri);
        assertEq(abi.encode(safe.getOwners()), abi.encode(owners));
        assertEq(guard.mainWallet(), main);

        // The same payment with the main wallet and one other key goes through.
        exec(MAIN, SECOND, friend, 100 ether, "");
        assertEq(friend.balance, 100 ether);
    }

    function _refused(Call memory c, bytes memory signatures, address sender, string memory what) private {
        uint256 nonce = safe.nonce();
        try this.submitAs(c, signatures, sender) {
            fail(what);
        } catch {}
        assertEq(safe.nonce(), nonce);
    }

    function submitAs(Call calldata c, bytes calldata signatures, address sender) external {
        vm.prank(sender);
        submit(c.to, c.value, c.data, 0, signatures);
    }

    /// @notice Anyone can pay the treasury with a plain transfer, also while the
    ///         agent watches it. Only the old 2,300-gas way of paying is too small.
    function test_AnyoneCanPayIt() public onlyFork {
        _open();
        address stranger = address(0x57A4);
        vm.deal(stranger, 3 ether);
        vm.prank(stranger);
        (bool ok,) = address(safe).call{value: 1 ether}("");
        assertTrue(ok);
        assertEq(address(safe).balance, 1 ether);
    }
}
