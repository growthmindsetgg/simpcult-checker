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

    function test_TheWholeMove() public onlyFork {
        nft = MockSimpNft(LIVE);
        assertEq(ILiveNft(LIVE).owner(), LIVE_MAIN);

        // Test wallet "main" takes the real main wallet's place.
        uint256[] memory ids = _holdings(LIVE_MAIN);
        assertGt(ids.length, 50);
        vm.startPrank(LIVE_MAIN);
        ILiveNft(LIVE).transferOwnership(main);
        for (uint256 i; i < ids.length; ++i) {
            nft.transferFrom(LIVE_MAIN, main, ids[i]);
        }
        vm.stopPrank();
        assertEq(nft.explicitOwnershipOf(ids[0]).startTimestamp, uint64(block.timestamp));

        launch(backup, 50);
        exec(MAIN, SECOND, address(safe), 0, ""); // the two test transactions
        exec(MAIN, BACKUP, address(safe), 0, "");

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
}
