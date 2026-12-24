// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {TreasuryBase, MockSimpNft} from "./utils/TreasuryBase.sol";
import {ISafeAdmin, Relay} from "./SimpTreasury.t.sol";
import {ISafe, ISafeProxyFactory, SafeV141} from "../src/treasury/ISafe.sol";
import {SimpTreasuryGuard} from "../src/treasury/SimpTreasuryGuard.sol";
import {SimpTreasuryLauncher} from "../src/treasury/SimpTreasuryLauncher.sol";
import {SimpNftMover} from "../src/treasury/SimpTreasuryParts.sol";
import {SimpDAO} from "../src/SimpDAO.sol";

interface ISafeMore {
    function enableModule(address) external;
    function disableModule(address, address) external;
    function setFallbackHandler(address) external;
    function approveHash(bytes32) external;
    function simulateAndRevert(address, bytes memory) external;
}

/// @dev Pays everything out, if the treasury ever runs it as its own code.
contract Drain {
    function drain(address payable to) external {
        to.transfer(address(this).balance);
    }
}

/// @dev A wallet's code that sends anything for anyone, like a careless EIP-7702 one.
contract OpenDelegate {
    function go(address to, bytes calldata data) external {
        (bool ok, bytes memory out) = to.call(data);
        if (!ok) {
            assembly {
                revert(add(out, 32), mload(out))
            }
        }
    }
}

/// @dev Runs a batch the way a Safe without any agent would.
contract BatchCaller {
    function run(address to, bytes calldata data) external {
        (bool ok,) = to.delegatecall(data);
        require(ok);
    }
}

/// @notice Attacks found by the independent review, and the neighbours of each.
///         All of them assume a batch that main and one other did sign, for example
///         because a page showed them something else.
contract TreasuryAttacksTest is TreasuryBase {
    address payable thief = payable(address(0xBADBAD));
    bytes4 private immutable NOT_ALLOWED = SimpTreasuryGuard.CallNotAllowed.selector;
    bytes4 private immutable BAD_BATCH = SimpTreasuryGuard.BadBatch.selector;
    bytes4 private immutable BAD_SIGNATURE = SimpTreasuryGuard.BadSignature.selector;

    function setUp() public {
        vm.warp(1_800_000_000);
        installSafe();
        nft = new MockSimpNft();
        launch(backup, 5);
        vm.deal(address(safe), 100 ether);
    }

    function _one(address to, bytes memory data) private pure returns (bytes memory) {
        Call[] memory c = new Call[](1);
        c[0] = Call(to, 0, data);
        return pack(c);
    }

    function _execData(address to, uint256 value, bytes memory data, uint8 op, bytes memory s)
        private
        pure
        returns (bytes memory)
    {
        return abi.encodeCall(ISafe.execTransaction, (to, value, data, op, 0, 0, 0, address(0), payable(0), s));
    }

    // -------------------------------------------- batches aimed at the agent itself

    /// @dev In a batch the calls come from the Safe, so they could pretend to be its
    ///      hooks and talk the agent into believing that everyone signed.
    function test_BatchCannotForgeTheHooks() public {
        bytes memory after_ = abi.encodeCall(guard.checkAfterExecution, (bytes32(0), true));
        bytes memory before = abi.encodePacked(guard.checkTransaction.selector, new bytes(480));
        execBatchFails(_one(address(guard), after_), NOT_ALLOWED);
        execBatchFails(_one(address(guard), before), NOT_ALLOWED);
        execBatchFails(_one(address(guard), ""), NOT_ALLOWED);
        execBatchFails(pair(thief, "", address(guard), 0, after_), NOT_ALLOWED); // not only the first call
        bytes memory err = abi.encodeWithSelector(NOT_ALLOWED);
        execFails(MAIN, SECOND, address(guard), after_, err);
        execFails(MAIN, SECOND, address(guard), before, err);
    }

    function test_NoOtherSafeSetting() public {
        bytes[] memory calls = new bytes[](8);
        calls[0] = abi.encodeCall(ISafeAdmin.setGuard, (address(0)));
        calls[1] = abi.encodeCall(ISafeAdmin.setGuard, (address(guard)));
        calls[2] = abi.encodeCall(ISafeAdmin.changeThreshold, (2));
        calls[3] = abi.encodeCall(ISafeMore.enableModule, (thief));
        calls[4] = abi.encodeCall(ISafeMore.disableModule, (address(1), thief));
        calls[5] = abi.encodeCall(ISafeMore.setFallbackHandler, (guard.handler()));
        calls[6] = abi.encodeCall(ISafeMore.approveHash, (bytes32(0)));
        calls[7] = _execData(thief, 1, "", 0, "");
        for (uint256 i; i < calls.length; ++i) {
            execBatchFails(_one(address(safe), calls[i]), NOT_ALLOWED);
            if (i != 0) execFails(MAIN, SECOND, address(safe), calls[i], abi.encodeWithSelector(NOT_ALLOWED));
        }
    }

    /// @dev A module that exists only while the batch runs is enough to plant a
    ///      hidden one. Refused at the door, and nothing to see afterwards.
    function test_NoModuleEvenForAMoment() public {
        execBatchFails(
            pair(
                address(safe),
                abi.encodeCall(ISafeMore.enableModule, (thief)),
                address(safe),
                0,
                abi.encodeCall(ISafeMore.disableModule, (address(1), thief))
            ),
            NOT_ALLOWED
        );
        vm.prank(thief);
        vm.expectRevert("GS104");
        ISafeAdmin(address(safe)).execTransactionFromModule(thief, 1, "", 0);
    }

    // ------------------------------------------------------- batches laid out oddly

    /// @dev The agent and MultiSendCallOnly must read the same bytes the same way.
    function test_OnlyPlainBatches() public {
        bytes memory hidden = abi.encodeCall(ISafeMore.enableModule, (thief));
        bytes memory item = abi.encodePacked(uint8(0), address(safe), uint256(0), hidden.length, hidden);
        bytes4 sel = 0x8d80ff0a;

        // The offset points past a harmless list to a second one.
        bytes memory harmless = abi.encodePacked(uint8(0), thief, uint256(0), uint256(0));
        bytes memory list = bytes.concat(abi.encode(harmless.length), harmless, new bytes(96 - harmless.length));
        list = bytes.concat(list, abi.encode(item.length), item, new bytes(31 - (item.length + 31) % 32));
        execBatchFails(bytes.concat(sel, abi.encode(uint256(0xa0)), list), BAD_BATCH);
    }

    /// @dev The second list sits inside the data of a harmless call, so every size
    ///      is right and only the offset gives it away: 32 (length) + 32 (offset)
    ///      + 85 (the front of the harmless call).
    function test_NoSecondListInsideACall() public {
        bytes memory hidden = _oneItem(thief, 1 ether);
        bytes memory carrier = bytes.concat(abi.encode(hidden.length), hidden);
        bytes memory list = abi.encodePacked(uint8(0), address(0xCAFE), uint256(0), carrier.length, carrier);
        bytes memory pad = new bytes(31 - (list.length + 31) % 32);
        bytes4 sel = 0x8d80ff0a;
        bytes memory data = bytes.concat(sel, abi.encode(uint256(149)), abi.encode(list.length), list, pad);
        uint256 before = thief.balance;

        execBatchFails(data, BAD_BATCH);
        assertEq(thief.balance, before);

        // Without the agent it works: Safe's own batch contract pays the thief.
        BatchCaller caller = new BatchCaller();
        vm.deal(address(caller), 1 ether);
        caller.run(SafeV141.MULTISEND_CALL_ONLY, data);
        assertEq(thief.balance, before + 1 ether);
    }

    function _oneItem(address to, uint256 value) private pure returns (bytes memory) {
        return abi.encodePacked(uint8(0), to, value, uint256(0));
    }

    function test_OnlyPlainBatchSizes() public {
        bytes4 sel = 0x8d80ff0a;
        // Longer or shorter than it says, and another function name.
        bytes memory good = _one(thief, "");
        execBatchFails(bytes.concat(good, new bytes(32)), BAD_BATCH);
        execBatchFails(bytes.concat(good, hex"00"), BAD_BATCH);
        bytes memory cut = _one(thief, "");
        assembly {
            mstore(cut, sub(mload(cut), 32))
        }
        execBatchFails(cut, BAD_BATCH);
        execBatchFails(bytes.concat(bytes4(0x12345678), new bytes(64)), BAD_BATCH);
        execBatchFails("", BAD_BATCH);
        execBatchFails(abi.encodeWithSelector(sel, new bytes(84)), BAD_BATCH); // half a call
        // A call whose data runs past the end of the list, or whose size overflows.
        execBatchFails(
            abi.encodeWithSelector(sel, abi.encodePacked(uint8(0), thief, uint256(0), uint256(1))), BAD_BATCH
        );
        execBatchFails(
            abi.encodeWithSelector(sel, abi.encodePacked(uint8(0), thief, uint256(0), type(uint256).max - 84)),
            BAD_BATCH
        );
        execBatchFails(bytes.concat(sel, abi.encode(uint256(32)), abi.encode(type(uint256).max)), BAD_BATCH);
        // MON sent along with the delegatecall itself.
        bytes memory s = sigs(MAIN, SECOND, txHash(SafeV141.MULTISEND_CALL_ONLY, 1, good, 1));
        vm.expectRevert(SimpTreasuryGuard.DelegateCallNotAllowed.selector);
        submit(SafeV141.MULTISEND_CALL_ONLY, 1, good, 1, s);
    }

    /// @dev Whatever a batch is made of: if it runs, the treasury's rules are intact.
    function testFuzz_NoBatchBreaksTheRules(bytes memory raw, uint8 which, uint256 value, bytes memory tail) public {
        bytes memory batch = _oneCallAnd(raw, which, value, tail);
        bytes memory s = sigs(MAIN, SECOND, txHash(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1));
        (bool ok,) = address(safe).call(_execData(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1, s));
        ok;
        _intact();
    }

    /// @dev The same with real functions of the Safe and the agent, two in a row.
    function testFuzz_NoKnownCallBreaksTheRules(uint256 seed) public {
        address a = seed % 3 == 0 ? address(guard) : address(safe);
        address b = (seed >> 8) % 3 == 0 ? address(guard) : address(safe);
        bytes memory batch = pair(a, _known(seed >> 16), b, 0, _known(seed >> 96));
        bytes memory s = sigs(MAIN, SECOND, txHash(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1));
        (bool ok,) = address(safe).call(_execData(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1, s));
        ok;
        if (guard.mainWallet() == second) return; // the co-signer may take over
        _intact();
    }

    function _known(uint256 seed) private view returns (bytes memory) {
        bytes4[10] memory f = [
            ISafeAdmin.swapOwner.selector,
            ISafeAdmin.addOwnerWithThreshold.selector,
            ISafeAdmin.removeOwner.selector,
            ISafeAdmin.changeThreshold.selector,
            ISafeAdmin.setGuard.selector,
            ISafeMore.enableModule.selector,
            ISafeMore.setFallbackHandler.selector,
            guard.setMainWallet.selector,
            guard.checkAfterExecution.selector,
            ISafeMore.approveHash.selector
        ];
        return abi.encodePacked(f[seed % 10], _word(seed >> 8), _word(seed >> 16), _word(seed >> 24));
    }

    function _word(uint256 seed) private view returns (bytes32) {
        address[9] memory w =
            [address(0), address(1), address(2), address(3), main, second, backup, thief, address(guard)];
        return bytes32(uint256(uint160(w[seed % 9])));
    }

    function _oneCallAnd(bytes memory raw, uint8 which, uint256 value, bytes memory tail)
        private
        view
        returns (bytes memory)
    {
        address[4] memory to = [address(safe), address(guard), address(0), thief];
        bytes memory item = abi.encodePacked(uint8(0), to[which % 4], value % 2 ether, raw.length, raw);
        return abi.encodeWithSignature("multiSend(bytes)", bytes.concat(item, tail));
    }

    /// @dev In later Safe versions address zero in a batch means the Safe itself. Not here.
    function test_AddressZeroIsNotTheSafe() public {
        execBatch(MAIN, SECOND, _one(address(0), abi.encodeCall(ISafeMore.enableModule, (thief))));
        _intact();
    }

    function _intact() private view {
        assertEq(abi.decode(safe.getStorageAt(SafeV141.GUARD_SLOT, 1), (address)), address(guard));
        assertEq(abi.decode(safe.getStorageAt(SafeV141.HANDLER_SLOT, 1), (address)), guard.handler());
        assertEq(address(uint160(uint256(vm.load(address(safe), bytes32(0))))), SafeV141.SINGLETON_L2);
        assertEq(safe.getThreshold(), 2);
        assertEq(guard.mainWallet(), main);
        assertTrue(safe.isOwner(main));
        assertFalse(guard.removed());
        (address[] memory modules,) = safe.getModulesPaginated(address(1), 10);
        assertEq(modules.length, 0);
    }

    // --------------------------------------------- a wallet's code instead of its key

    /// @dev Main is an EIP-7702 account whose code sends what a stranger asks for.
    function test_MainsCodeIsNotMainsKey() public {
        vm.etch(main, address(new OpenDelegate()).code);
        bytes32 h = txHash(thief, 100 ether, "", 0);
        bytes memory own = abi.encodePacked(uint256(uint160(main)), uint256(0), uint8(1));
        bytes memory s = main < second ? bytes.concat(own, sig(SECOND, h)) : bytes.concat(sig(SECOND, h), own);
        bytes memory send = _execData(thief, 100 ether, "", 0, s);
        vm.prank(second);
        vm.expectRevert(BAD_SIGNATURE);
        OpenDelegate(main).go(address(safe), send);

        // The same by approving on-chain first.
        OpenDelegate(main).go(address(safe), abi.encodeCall(ISafeMore.approveHash, (h)));
        vm.expectRevert(BAD_SIGNATURE);
        submit(thief, 100 ether, "", 0, s);

        // A real signature of such an account still works.
        exec(MAIN, SECOND, thief, 1, "");
    }

    /// @dev Every last byte there is, with main's address, main's signature for
    ///      something else, or a genuine signature of the backup key.
    function test_NoSignatureTypePassesForMain() public {
        bytes32 h = txHash(thief, 1 ether, "", 0);
        bytes memory other = sig(MAIN, keccak256("something else"));
        bytes memory theirs = sig(BACKUP, h);
        bytes memory name = abi.encodePacked(uint256(uint160(main)), uint256(130), uint8(0));
        for (uint256 v; v < 256; ++v) {
            _refused(h, name, uint8(v));
            _refused(h, theirs, uint8(v));
            _refused(h, other, uint8(v));
        }
        assertEq(thief.balance, 0);
    }

    function _refused(bytes32 h, bytes memory fake, uint8 v) private {
        fake[64] = bytes1(v);
        bytes memory real = sig(SECOND, h);
        assertFalse(_try(bytes.concat(fake, real, new bytes(32))));
        assertFalse(_try(bytes.concat(real, fake, new bytes(32))));
    }

    function _try(bytes memory s) private returns (bool ok) {
        bytes memory data = _execData(thief, 1 ether, "", 0, s);
        vm.prank(second);
        (ok,) = address(safe).call(data);
    }

    // ------------------------------------------------------------------ the rest

    /// @dev Losing main's key locks the treasury. That is the price of "always main",
    ///      and there is no quiet way around it.
    function test_WithoutMainNothingMoves() public {
        bytes memory err = abi.encodeWithSelector(SimpTreasuryGuard.MainWalletMustSign.selector);
        execFails(SECOND, BACKUP, thief, "", err);
        execFails(SECOND, BACKUP, address(guard), abi.encodeCall(guard.setMainWallet, (second)), err);
        execFails(SECOND, BACKUP, address(safe), abi.encodeCall(ISafeAdmin.addOwnerWithThreshold, (thief, 2)), err);
    }

    /// @dev Safe lets anyone try code out on it, and always undoes it.
    function test_TryingOutChangesNothing() public {
        Drain code = new Drain();
        (bool ok,) = address(safe)
            .call(abi.encodeCall(ISafeMore.simulateAndRevert, (address(code), abi.encodeCall(Drain.drain, (thief)))));
        assertFalse(ok);
        assertEq(thief.balance, 0);
        exec(MAIN, SECOND, thief, 1, "");
        _intact();
    }

    /// @dev Someone may send the very same creation first. They pay for exactly our
    ///      contracts, with our signers, at the address we worked out.
    function test_CreatedByAStrangerIsTheSame() public {
        address create2 = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
        bytes memory init = bytes.concat(
            type(SimpTreasuryLauncher).creationCode,
            abi.encode(SimpTreasuryLauncher.Settings(main, second, backup, address(nft), 5, bytes32(uint256(99))))
        );
        address want = vm.computeCreate2Address(0, keccak256(init), create2);
        vm.prank(thief);
        (bool ok,) = create2.call(bytes.concat(bytes32(0), init));
        assertTrue(ok);
        SimpTreasuryLauncher made = SimpTreasuryLauncher(want);
        assertEq(made.mainWallet(), main);
        assertEq(SimpTreasuryGuard(made.guard()).treasury(), made.treasury());
        assertEq(ISafe(made.treasury()).getOwners().length, 3);
        (ok,) = create2.call(bytes.concat(bytes32(0), init));
        assertFalse(ok);
    }

    /// @dev Known and stated openly: votes are per wallet, so somebody with eleven
    ///      NFTs in eleven wallets can pass a vote alone. It still moves nothing.
    function test_OneHolderWithElevenWalletsStillMovesNothing() public {
        for (uint256 i = 1; i <= 11; ++i) {
            nft.mint(address(uint160(0x50000 + i)), i);
        }
        vm.warp(vm.getBlockTimestamp() + 1);
        vm.prank(address(uint160(0x50001)));
        uint256 id =
            dao.propose(1, "Pay me", "", SimpDAO.Action(SimpDAO.Kind.SendMon, address(0), thief, 100 ether, ""));
        for (uint256 i = 1; i <= 11; ++i) {
            vm.prank(address(uint160(0x50000 + i)));
            dao.castVote(id, true, i);
        }
        vm.warp(vm.getBlockTimestamp() + 3 days);
        assertEq(uint8(dao.state(id)), uint8(SimpDAO.State.Passed));
        assertEq(address(safe).balance, 100 ether);
        vm.warp(vm.getBlockTimestamp() + 30 days);
        assertEq(uint8(dao.state(id)), uint8(SimpDAO.State.Expired));
    }

    // ------------------------------------- signer changes that would lock the treasury

    function _swap(address out, address in_) private view returns (bytes memory) {
        return abi.encodeCall(ISafeAdmin.swapOwner, (_before(out), out, in_));
    }

    function _bothMustStay(bytes memory batch) private {
        bytes memory s = sigs(MAIN, SECOND, txHash(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1));
        vm.expectRevert(SimpTreasuryGuard.BothSignersMustStay.selector);
        submit(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1, s);
    }

    /// @dev One wrong paste, signed by both keys, must not end in a dead treasury.
    function test_AWrongAddressCannotLockTheTreasury() public {
        launch(address(0), 5);
        _bothMustStay(_one(address(safe), _swap(second, thief)));
        // The same while the main wallet's place is handed over.
        _bothMustStay(
            pair(address(guard), abi.encodeCall(guard.setMainWallet, (second)), address(safe), 0, _swap(main, thief))
        );
    }

    /// @dev The main wallet can't leave a second key alone with one nobody has tried.
    function test_HandoverCannotLeaveAnUntriedKey() public {
        launch(thief, 5);
        bytes memory off = abi.encodeCall(ISafeAdmin.removeOwner, (_before(main), main, 2));
        _bothMustStay(pair(address(guard), abi.encodeCall(guard.setMainWallet, (second)), address(safe), 0, off));
    }

    /// @dev Swapping both other keys at once would let a thief hold the treasury hostage.
    function test_BothOtherKeysCannotBeSwappedAtOnce() public {
        address[] memory list = safe.getOwners();
        assertTrue(list[0] == main && list[1] == second && list[2] == backup);
        Call[] memory c = new Call[](2);
        c[0] = Call(address(safe), 0, abi.encodeCall(ISafeAdmin.removeOwner, (second, backup, 2)));
        c[1] = Call(address(safe), 0, abi.encodeCall(ISafeAdmin.swapOwner, (main, second, thief)));
        _bothMustStay(pack(c));
    }

    /// @dev The second key is lost; the working backup can't be taken off by mistake.
    function test_TheKeyThatSignsCannotBeTakenOff() public {
        exec(MAIN, SECOND, address(1), 1, "");
        bytes memory off = abi.encodeCall(ISafeAdmin.removeOwner, (_before(backup), backup, 2));
        bytes memory s = sigs(MAIN, BACKUP, txHash(address(safe), 0, off, 0));
        vm.expectRevert(SimpTreasuryGuard.BothSignersMustStay.selector);
        submit(address(safe), 0, off, 0, s);
    }

    function test_MoverStopsWhenTheAgentIsGone() public {
        exec(MAIN, SECOND, address(1), 1, "");
        exec(MAIN, BACKUP, address(1), 1, "");
        for (uint256 i = 1; i <= 8; ++i) {
            nft.mint(main, i);
        }
        vm.prank(main);
        nft.setApprovalForAll(address(mover), true);
        bytes memory off = abi.encodeCall(ISafeAdmin.setGuard, (address(0)));
        submit(address(safe), 0, off, 0, sigs3(txHash(address(safe), 0, off, 0)));
        uint256[] memory ids = new uint256[](3);
        (ids[0], ids[1], ids[2]) = (1, 2, 3);
        vm.prank(main);
        vm.expectRevert(SimpNftMover.TreasuryHasNoAgent.selector);
        mover.moveToTreasury(ids, 5);
    }

    // ---------------------------------------------------- random signer changes

    uint256 private _seed;

    function _rand(uint256 n) private returns (uint256) {
        _seed = uint256(keccak256(abi.encode(_seed)));
        return _seed % n;
    }

    /// @dev Five real keys, and two addresses nobody can sign for.
    function _key(uint256 i) private pure returns (uint256) {
        return i == 0 ? MAIN : i == 1 ? SECOND : i == 2 ? BACKUP : 0xF0 + i;
    }

    function _who() private returns (address) {
        uint256 k = _rand(7);
        return k < 5 ? vm.addr(_key(k)) : k == 5 ? address(0xDEAD) : address(guard);
    }

    function _change() private returns (Call memory c) {
        address one = _who();
        address prev = address(1);
        address[] memory list = safe.getOwners();
        for (uint256 i; i < list.length && list[i] != one; ++i) {
            prev = list[i];
        }
        uint256 k = _rand(4);
        c.to = address(safe);
        if (k == 0) {
            c.data = abi.encodeCall(ISafeAdmin.swapOwner, (prev, one, _who()));
        } else if (k == 1) {
            c.data = abi.encodeCall(ISafeAdmin.removeOwner, (prev, one, _rand(5) == 0 ? 1 + _rand(3) : 2));
        } else if (k == 2) {
            c.data = abi.encodeCall(ISafeAdmin.addOwnerWithThreshold, (one, _rand(5) == 0 ? 1 + _rand(3) : 2));
        } else {
            c.to = address(guard);
            c.data = abi.encodeCall(guard.setMainWallet, (one));
        }
    }

    /// @dev Whatever signer changes go through, the main wallet and one more key keep working.
    function testFuzz_SignerChangesNeverLockTheTreasury(uint256 seed) public {
        _seed = seed;
        if (_rand(3) == 0) launch(address(0), 5);
        for (uint256 i; i < 25; ++i) {
            uint256 a = _key(_rand(5));
            for (uint256 k; k < 5; ++k) {
                if (vm.addr(_key(k)) == guard.mainWallet()) a = _key(k);
            }
            uint256 b = _key(_rand(5));
            if (a == b) continue;
            Call[] memory c = new Call[](1 + _rand(2));
            for (uint256 j; j < c.length; ++j) {
                c[j] = _change();
            }
            bytes memory batch = pack(c);
            bytes memory s = sigs(a, b, txHash(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1));
            (bool ok,) = address(safe).call(_execData(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1, s));
            if (!ok) continue;
            address now_ = guard.mainWallet();
            assertTrue(now_ == vm.addr(a) || now_ == vm.addr(b), "main is one of the two that signed");
            assertTrue(safe.isOwner(vm.addr(a)) && safe.isOwner(vm.addr(b)), "both still signers");
            assertEq(safe.getThreshold(), 2);
        }
    }
}
