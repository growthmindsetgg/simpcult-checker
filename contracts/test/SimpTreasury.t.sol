// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {TreasuryBase, MockSimpNft} from "./utils/TreasuryBase.sol";
import {ISafe, SafeV141} from "../src/treasury/ISafe.sol";
import {SimpTreasuryLauncher} from "../src/treasury/SimpTreasuryLauncher.sol";
import {SimpTreasuryGuard} from "../src/treasury/SimpTreasuryGuard.sol";
import {SimpTreasurySetup, SimpTreasuryHandler, SimpNftMover} from "../src/treasury/SimpTreasuryParts.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC1155} from "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";

contract Coin is ERC20("Coin", "C") {
    constructor(address to) {
        _mint(to, 1000 ether);
    }
}

contract Items is ERC1155("") {
    function mint(address to) external {
        _mint(to, 1, 5, "");
    }

    function mintTwo(address to) external {
        uint256[] memory ids = new uint256[](2);
        uint256[] memory amounts = new uint256[](2);
        (ids[0], ids[1], amounts[0], amounts[1]) = (1, 2, 3, 4);
        _mintBatch(to, ids, amounts, "");
    }
}

/// @dev Run by delegatecall it would empty the treasury and rewrite its settings.
contract Thief {
    function steal(address payable to) external {
        to.transfer(address(this).balance);
    }
}

/// @dev Says yes to every signature check, as a hostile contract signer could.
contract YesSigner {
    fallback() external {
        assembly {
            mstore(0, shl(224, 0x20c13b0b))
            return(0, 32)
        }
    }
}

/// @dev Runs two treasury transactions inside one Ethereum transaction.
contract Relay {
    function both(address safe, bytes calldata one, bytes calldata two) external {
        (bool a,) = safe.call(one);
        (bool b,) = safe.call(two);
        require(a && b, "one failed");
    }

    function run(address to, bytes calldata data) external {
        (bool ok, bytes memory out) = to.call(data);
        if (!ok) {
            assembly {
                revert(add(out, 32), mload(out))
            }
        }
    }
}

contract SimpTreasuryTest is TreasuryBase {
    address payable friend = payable(address(0xF00D));
    Coin coin;

    function setUp() public {
        vm.warp(1_800_000_000);
        installSafe();
        nft = new MockSimpNft();
        launch(backup, 5);
        vm.deal(address(safe), 100 ether);
        coin = new Coin(address(safe));
    }

    // ------------------------------------------------------------ creation

    function test_LaunchedState() public view {
        assertEq(safe.getThreshold(), 2);
        assertEq(safe.getOwners().length, 3);
        assertTrue(safe.isOwner(main) && safe.isOwner(second) && safe.isOwner(backup));
        assertEq(guard.treasury(), address(safe));
        assertEq(guard.mainWallet(), main);
        assertEq(guard.launcher(), address(launcher));
        assertEq(guard.handler(), launcher.handler());
        assertEq(dao.treasury(), address(safe));
        assertEq(address(dao.nft()), address(nft));
        assertEq(mover.treasury(), address(safe));
        assertEq(mover.mainWallet(), main);
        assertEq(mover.keep(), 5);
        assertEq(address(uint160(uint256(vm.load(address(safe), bytes32(0))))), SafeV141.SINGLETON_L2);
    }

    function test_LaunchWithoutBackupKey() public {
        launch(address(0), 5);
        assertEq(safe.getOwners().length, 2);
        vm.deal(address(safe), 1 ether);
        exec(MAIN, SECOND, friend, 1 ether, "");
        assertEq(friend.balance, 1 ether);
    }

    function _launchFails(address m, address s, address b, address n) private {
        vm.expectRevert();
        new SimpTreasuryLauncher(SimpTreasuryLauncher.Settings(m, s, b, n, 5, 0));
    }

    function test_LaunchRefusesBadSettings() public {
        _launchFails(address(0), second, backup, address(nft));
        _launchFails(main, address(0), backup, address(nft));
        _launchFails(main, main, backup, address(nft));
        _launchFails(main, second, main, address(nft));
        _launchFails(main, second, second, address(nft));
        _launchFails(main, second, address(1), address(nft)); // the Safe's own list marker
        _launchFails(main, second, backup, address(0xdead)); // no NFT contract there
        vm.expectRevert(SimpTreasuryLauncher.BadKeep.selector);
        new SimpTreasuryLauncher(SimpTreasuryLauncher.Settings(main, second, backup, address(nft), 0, 0));
    }

    function test_LaunchRefusesFakeSafeContracts() public {
        address[3] memory parts = [SafeV141.SINGLETON_L2, SafeV141.PROXY_FACTORY, SafeV141.MULTISEND_CALL_ONLY];
        for (uint256 i; i < 3; ++i) {
            bytes memory real = parts[i].code;
            vm.etch(parts[i], bytes.concat(real, hex"00"));
            vm.expectRevert(SimpTreasuryLauncher.SafeContractsNotOfficial.selector);
            new SimpTreasuryLauncher(SimpTreasuryLauncher.Settings(main, second, backup, address(nft), 5, 0));
            vm.etch(parts[i], real);
        }
    }

    function test_CannotSetUpTwice() public {
        address[] memory owners = new address[](1);
        owners[0] = friend;
        vm.expectRevert("GS200");
        safe.setup(owners, 1, address(0), "", address(0), address(0), 0, payable(0));
    }

    function test_SetupHelperIsUselessAfterwards() public {
        SimpTreasurySetup helper = new SimpTreasurySetup();
        vm.expectRevert(SimpTreasurySetup.OnlyDuringSetup.selector);
        helper.installGuard(friend);
    }

    // ------------------------------------------------------ the two signatures

    function test_MainWithSecondOrBackupCanSend() public {
        exec(MAIN, SECOND, friend, 1 ether, "");
        exec(MAIN, BACKUP, friend, 2 ether, "");
        exec(MAIN, SECOND, address(coin), 0, abi.encodeCall(coin.transfer, (friend, 3 ether)));
        nft.mint(address(safe), 9);
        exec(BACKUP, MAIN, address(nft), 0, abi.encodeCall(nft.safeTransferFrom, (address(safe), address(0xF00E), 9)));
        assertEq(friend.balance, 3 ether);
        assertEq(coin.balanceOf(friend), 3 ether);
        assertEq(nft.ownerOf(9), address(0xF00E));
        assertEq(safe.nonce(), 4);
    }

    function test_NoSingleKeyCanSend() public {
        bytes32 h = txHash(friend, 1 ether, "", 0);
        uint256[3] memory keys = [MAIN, SECOND, BACKUP];
        for (uint256 i; i < 3; ++i) {
            bytes memory one = sig(keys[i], h);
            vm.expectRevert("GS020");
            submit(friend, 1 ether, "", 0, one);
            vm.expectRevert("GS026"); // the same signature twice
            submit(friend, 1 ether, "", 0, bytes.concat(one, one));
            // Sending it as well as signing it does not make two.
            bytes memory own = abi.encodePacked(uint256(uint160(vm.addr(keys[i]))), uint256(0), uint8(1));
            vm.prank(vm.addr(keys[i]));
            vm.expectRevert("GS026");
            submit(friend, 1 ether, "", 0, bytes.concat(one, own));
        }
        assertEq(friend.balance, 0);
    }

    function test_SecondAndBackupTogetherCannotSend() public {
        execFails(SECOND, BACKUP, friend, "", abi.encodeWithSelector(SimpTreasuryGuard.MainWalletMustSign.selector));
    }

    function test_ForgedMainSignatureOnTheEndIsIgnored() public {
        bytes32 h = txHash(friend, 1 ether, "", 0);
        bytes memory two = sigs(SECOND, BACKUP, h);
        bytes[4] memory extras = [
            abi.encodePacked(uint256(uint160(main)), uint256(0), uint8(1)), // "sent by main"
            abi.encodePacked(uint256(uint160(main)), uint256(0), uint8(0)), // "main is a contract"
            sig(MAIN, keccak256("some other message")),
            sig(MAIN, h) // even a real one does not count in third place
        ];
        for (uint256 i; i < extras.length; ++i) {
            vm.expectRevert(SimpTreasuryGuard.MainWalletMustSign.selector);
            submit(friend, 1 ether, "", 0, bytes.concat(two, extras[i]));
        }
    }

    function test_MainCannotBeClaimedInsideTheCountedSignatures() public {
        bytes32 h = txHash(friend, 1 ether, "", 0);
        bytes memory claim = abi.encodePacked(uint256(uint160(main)), uint256(0), uint8(1));
        bytes memory s = main < second ? bytes.concat(claim, sig(SECOND, h)) : bytes.concat(sig(SECOND, h), claim);
        vm.prank(second);
        vm.expectRevert("GS025");
        submit(friend, 1 ether, "", 0, s);
    }

    function test_ContractSignatureNeverCountsAsMain() public {
        // Suppose the main wallet's address runs code that says yes to anything.
        vm.etch(main, address(new YesSigner()).code);
        bytes32 h = txHash(friend, 1 ether, "", 0);
        bytes memory claim = abi.encodePacked(uint256(uint160(main)), uint256(130), uint8(0));
        bytes memory s = main < second ? bytes.concat(claim, sig(SECOND, h)) : bytes.concat(sig(SECOND, h), claim);
        vm.expectRevert(SimpTreasuryGuard.BadSignature.selector);
        submit(friend, 1 ether, "", 0, bytes.concat(s, abi.encode(uint256(0))));
    }

    /// @dev Being the sender does not count as a signature, for either of the two:
    ///      a wallet's code can send things its key never signed (EIP-7702).
    function test_SendingIsNotSigning() public {
        uint256[2] memory keys = [MAIN, SECOND];
        for (uint256 i; i < 2; ++i) {
            address sender = vm.addr(keys[i]);
            uint256 other = keys[1 - i];
            bytes32 h = txHash(friend, 1 ether, "", 0);
            bytes memory own = abi.encodePacked(uint256(uint160(sender)), uint256(0), uint8(1));
            bytes memory s =
                sender < vm.addr(other) ? bytes.concat(own, sig(other, h)) : bytes.concat(sig(other, h), own);
            vm.prank(sender);
            vm.expectRevert(SimpTreasuryGuard.BadSignature.selector);
            submit(friend, 1 ether, "", 0, s);
        }
        // With both signatures there, anyone may send it.
        bytes memory both = sigs(MAIN, SECOND, txHash(friend, 1 ether, "", 0));
        vm.prank(address(0xCAFE));
        submit(friend, 1 ether, "", 0, both);
        assertEq(friend.balance, 1 ether);
    }

    /// @dev Wallets show those as an unreadable code, so nobody can check what they sign.
    function test_PersonalMessageSignatureRefused() public {
        bytes32 h = txHash(friend, 1 ether, "", 0);
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(MAIN, keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", h)));
        bytes memory m = abi.encodePacked(r, s, v + 4);
        bytes memory all = main < second ? bytes.concat(m, sig(SECOND, h)) : bytes.concat(sig(SECOND, h), m);
        vm.expectRevert(SimpTreasuryGuard.BadSignature.selector);
        submit(friend, 1 ether, "", 0, all);
    }

    function test_SignaturesWorkOnceAndOnlyForWhatWasSigned() public {
        bytes32 h = txHash(friend, 1 ether, "", 0);
        bytes memory s = sigs(MAIN, SECOND, h);
        vm.expectRevert();
        submit(friend, 2 ether, "", 0, s);
        vm.expectRevert();
        submit(address(0xBAD), 1 ether, "", 0, s);
        submit(friend, 1 ether, "", 0, s);
        vm.expectRevert();
        submit(friend, 1 ether, "", 0, s);
        assertEq(friend.balance, 1 ether);
    }

    /// @dev Any two signers, any trailing bytes: money moves only if main is one of the two.
    function testFuzz_OnlyPairsWithMain(uint8 a, uint8 b, bytes calldata tail) public {
        uint256[4] memory keys = [MAIN, SECOND, BACKUP, uint256(0xBAD)];
        a = uint8(bound(a, 0, 3));
        b = uint8(bound(b, 0, 3));
        bytes memory s = bytes.concat(sigs(keys[a], keys[b], txHash(friend, 1 ether, "", 0)), tail);
        bool allowed = a != b && a != 3 && b != 3 && (a == 0 || b == 0);
        if (!allowed) vm.expectRevert();
        submit(friend, 1 ether, "", 0, s);
        assertEq(friend.balance, allowed ? 1 ether : 0);
    }

    /// @dev Second's real signature next to 65 bytes of anything.
    function testFuzz_NoBytesPassForMain(bytes32 r, bytes32 s, uint8 v, bool first, address sender) public {
        vm.assume(sender != main);
        bytes32 h = txHash(friend, 1 ether, "", 0);
        bytes memory junk = abi.encodePacked(r, s, v);
        bytes memory all = first ? bytes.concat(junk, sig(SECOND, h)) : bytes.concat(sig(SECOND, h), junk);
        vm.prank(sender);
        vm.expectRevert();
        submit(friend, 1 ether, "", 0, all);
    }

    // ----------------------------------------------------- ways around the agent

    function test_NoDelegateCallsExceptSafesOwnBatch() public {
        address thief = address(new Thief());
        bytes memory data = abi.encodeCall(Thief.steal, (friend));
        bytes memory s = sigs(MAIN, SECOND, txHash(thief, 0, data, 1));
        vm.expectRevert(SimpTreasuryGuard.DelegateCallNotAllowed.selector);
        submit(thief, 0, data, 1, s);

        // Nor from inside a batch.
        bytes memory batch = abi.encodeWithSignature(
            "multiSend(bytes)", abi.encodePacked(uint8(1), thief, uint256(0), data.length, data)
        );
        s = sigs(MAIN, SECOND, txHash(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1));
        vm.expectRevert(SimpTreasuryGuard.BadBatch.selector);
        submit(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1, s);
    }

    function test_BatchIsAllOrNothing() public {
        execBatch(MAIN, SECOND, pair(address(coin), abi.encodeCall(coin.transfer, (friend, 1)), friend, 1 ether, ""));
        assertEq(coin.balanceOf(friend), 1);
        assertEq(friend.balance, 1 ether);

        bytes memory batch = pair(address(coin), abi.encodeCall(coin.transfer, (friend, 1)), friend, 1000 ether, "");
        bytes memory s = sigs(MAIN, SECOND, txHash(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1));
        uint256 nonce = safe.nonce();
        vm.expectRevert("GS013");
        submit(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1, s);
        assertEq(coin.balanceOf(friend), 1);
        assertEq(safe.nonce(), nonce);
    }

    function test_NoModules() public {
        execFails(
            MAIN,
            SECOND,
            address(safe),
            abi.encodeWithSignature("enableModule(address)", friend),
            abi.encodeWithSelector(SimpTreasuryGuard.CallNotAllowed.selector)
        );
    }

    function test_HandlerCannotBeSwapped() public {
        execFails(
            MAIN,
            SECOND,
            address(safe),
            abi.encodeWithSignature("setFallbackHandler(address)", friend),
            abi.encodeWithSelector(SimpTreasuryGuard.CallNotAllowed.selector)
        );
    }

    function test_GasRefundsRefused() public {
        uint256[3][4] memory gas = [[uint256(1), 0, 0], [uint256(0), 1, 0], [uint256(0), 0, 1], [uint256(1), 1, 1]];
        for (uint256 i; i < gas.length; ++i) {
            bytes32 h = safe.getTransactionHash(
                friend, 0, "", 0, gas[i][0], gas[i][1], gas[i][2], address(0), address(0), safe.nonce()
            );
            bytes memory s = sigs(MAIN, SECOND, h);
            vm.expectRevert(SimpTreasuryGuard.GasFieldsMustBeZero.selector);
            safe.execTransaction(friend, 0, "", 0, gas[i][0], gas[i][1], gas[i][2], address(0), payable(0), s);
        }
        bytes32 h2 = safe.getTransactionHash(friend, 0, "", 0, 0, 0, 0, address(coin), friend, safe.nonce());
        bytes memory s2 = sigs(MAIN, SECOND, h2);
        vm.expectRevert(SimpTreasuryGuard.GasFieldsMustBeZero.selector);
        safe.execTransaction(friend, 0, "", 0, 0, 0, 0, address(coin), friend, s2);
    }

    function _signed(uint256 nonce, Call memory c) private view returns (bytes memory) {
        bytes32 h = safe.getTransactionHash(c.to, c.value, c.data, 0, 0, 0, 0, address(0), address(0), nonce);
        return sigs(MAIN, SECOND, h);
    }

    function _execData(uint256 nonce, address to, uint256 value, bytes memory data)
        private
        view
        returns (bytes memory)
    {
        return _encode(Call(to, value, data), _signed(nonce, Call(to, value, data)));
    }

    function _encode(Call memory c, bytes memory s) private pure returns (bytes memory) {
        return abi.encodeCall(ISafe.execTransaction, (c.to, c.value, c.data, 0, 0, 0, 0, address(0), payable(0), s));
    }

    function test_NoTransactionInsideAnother() public {
        Relay relay = new Relay();
        uint256 n = safe.nonce();
        bytes memory inner = _execData(n + 1, friend, 1 ether, "");
        bytes memory outer = _execData(n, address(relay), 0, abi.encodeCall(Relay.run, (address(safe), inner)));
        (bool ok, bytes memory out) = address(safe).call(outer);
        assertFalse(ok);
        assertEq(out, abi.encodeWithSignature("Error(string)", "GS013"));
        assertEq(friend.balance, 0);
    }

    function test_TwoTransactionsInARowInOneGo() public {
        Relay relay = new Relay();
        uint256 n = safe.nonce();
        relay.both(address(safe), _execData(n, friend, 1 ether, ""), _execData(n + 1, friend, 1 ether, ""));
        assertEq(friend.balance, 2 ether);
    }

    function test_TreasuryDoesNotApproveSignedMessages() public {
        bytes32 h = keccak256("sell everything");
        (bool ok,) =
            address(safe).call(abi.encodeWithSignature("isValidSignature(bytes32,bytes)", h, sigs(SECOND, BACKUP, h)));
        assertFalse(ok);
        (ok,) = address(safe).call(abi.encodeWithSignature("isValidSignature(bytes,bytes)", "x", sigs(MAIN, SECOND, h)));
        assertFalse(ok);
    }

    function test_OutsidersCannotUseTheAgent() public {
        vm.expectRevert(SimpTreasuryGuard.OnlyTreasury.selector);
        guard.checkTransaction(friend, 0, "", 0, 0, 0, 0, address(0), payable(0), "", friend);
        vm.expectRevert(SimpTreasuryGuard.OnlyTreasury.selector);
        guard.checkAfterExecution(0, true);
        vm.prank(main);
        vm.expectRevert(SimpTreasuryGuard.OnlyTreasury.selector);
        guard.setMainWallet(friend);
        assertTrue(guard.supportsInterface(0xe6d7a83a) && guard.supportsInterface(0x01ffc9a7));
        assertFalse(guard.supportsInterface(0xffffffff));
    }

    function test_OwnersCannotCallSafeSettingsDirectly() public {
        vm.startPrank(main);
        vm.expectRevert("GS031");
        ISafeAdmin(address(safe)).setGuard(address(0));
        vm.expectRevert("GS031");
        ISafeAdmin(address(safe)).changeThreshold(1);
        vm.expectRevert("GS104");
        ISafeAdmin(address(safe)).execTransactionFromModule(friend, 1 ether, "", 0);
    }

    // ------------------------------------------------------------- receiving

    function test_ReceivesEverything() public {
        nft.mint(friend, 3);
        vm.prank(friend);
        nft.safeTransferFrom(friend, address(safe), 3);
        assertEq(nft.ownerOf(3), address(safe));
        Items items = new Items();
        items.mint(address(safe));
        items.mintTwo(address(safe));
        assertEq(items.balanceOf(address(safe), 1), 8);
        vm.deal(friend, 1 ether);
        vm.prank(friend);
        (bool ok,) = address(safe).call{value: 1 ether}("");
        assertTrue(ok);
        SimpTreasuryHandler h = SimpTreasuryHandler(launcher.handler());
        assertTrue(
            h.supportsInterface(0x150b7a02) && h.supportsInterface(0x4e2312e0) && h.supportsInterface(0x01ffc9a7)
        );
        assertFalse(h.supportsInterface(0x1626ba7e));
    }

    // -------------------------------------------------------- changing signers

    function test_AlwaysExactlyTwoSignatures() public {
        execFails(
            MAIN,
            SECOND,
            address(safe),
            abi.encodeCall(ISafeAdmin.changeThreshold, (1)),
            abi.encodeWithSelector(SimpTreasuryGuard.CallNotAllowed.selector)
        );
        // Three would lock the treasury for good if the third key were lost.
        uint256[2] memory bad = [uint256(1), 3];
        for (uint256 i; i < 2; ++i) {
            execFails(
                MAIN,
                SECOND,
                address(safe),
                abi.encodeCall(ISafeAdmin.addOwnerWithThreshold, (friend, bad[i])),
                abi.encodeWithSelector(SimpTreasuryGuard.NeedsTwoSignatures.selector)
            );
        }
        exec(MAIN, SECOND, address(safe), 0, abi.encodeCall(ISafeAdmin.addOwnerWithThreshold, (friend, 2)));
        assertEq(safe.getOwners().length, 4);
    }

    function test_MainCannotBeDroppedByMistake() public {
        bytes memory err = abi.encodeWithSelector(SimpTreasuryGuard.BothSignersMustStay.selector);
        execFails(MAIN, SECOND, address(safe), abi.encodeCall(ISafeAdmin.removeOwner, (_before(main), main, 2)), err);
        execFails(MAIN, SECOND, address(safe), abi.encodeCall(ISafeAdmin.swapOwner, (_before(main), main, friend)), err);
    }

    /// @dev Naming one that cannot sign would lock the treasury for good.
    function test_OnlyTheOtherSignerCanBecomeMain() public {
        address[7] memory bad = [address(0), address(safe), address(guard), address(dao), friend, backup, main];
        for (uint256 i; i < 7; ++i) {
            execFails(MAIN, SECOND, address(guard), abi.encodeCall(guard.setMainWallet, (bad[i])), bytes("GS013"));
        }
    }

    function test_ReplaceALostSecondKey() public {
        uint256 fresh = 0xF4E54;
        exec(
            MAIN,
            BACKUP,
            address(safe),
            0,
            abi.encodeCall(ISafeAdmin.swapOwner, (_before(second), second, vm.addr(fresh)))
        );
        exec(MAIN, fresh, friend, 1 ether, "");
        execFails(MAIN, SECOND, friend, "", bytes("GS026"));
        execFails(fresh, BACKUP, friend, "", abi.encodeWithSelector(SimpTreasuryGuard.MainWalletMustSign.selector));
    }

    function test_ReplaceTheMainWallet() public {
        // 1. The new wallet becomes a signer.
        uint256 fresh = 0xF4E54;
        exec(MAIN, SECOND, address(safe), 0, abi.encodeCall(ISafeAdmin.addOwnerWithThreshold, (vm.addr(fresh), 2)));

        // 2. It signs next to the old main wallet for its new place.
        bytes memory hand = abi.encodeCall(guard.setMainWallet, (vm.addr(fresh)));
        execFails(
            SECOND, BACKUP, address(guard), hand, abi.encodeWithSelector(SimpTreasuryGuard.MainWalletMustSign.selector)
        );
        execFails(MAIN, SECOND, address(guard), hand, bytes("GS013"));
        exec(MAIN, fresh, address(guard), 0, hand);
        assertEq(guard.mainWallet(), vm.addr(fresh));

        // 3. It takes the old one off together with another signer.
        bytes memory off = abi.encodeCall(ISafeAdmin.removeOwner, (_before(main), main, 2));
        execFails(
            fresh, MAIN, address(safe), off, abi.encodeWithSelector(SimpTreasuryGuard.BothSignersMustStay.selector)
        );
        exec(fresh, SECOND, address(safe), 0, off);
        exec(fresh, SECOND, friend, 1 ether, "");
        execFails(MAIN, SECOND, friend, "", bytes("GS026"));
        execFails(SECOND, BACKUP, friend, "", abi.encodeWithSelector(SimpTreasuryGuard.MainWalletMustSign.selector));
    }

    /// @dev Without a backup the old key can only leave once the new one has signed.
    function test_ReplaceTheSecondKeyWithoutABackup() public {
        launch(address(0), 5);
        vm.deal(address(safe), 2 ether);
        uint256 fresh = 0xF4E54;
        bytes memory swap = abi.encodeCall(ISafeAdmin.swapOwner, (_before(second), second, vm.addr(fresh)));
        execFails(
            MAIN, SECOND, address(safe), swap, abi.encodeWithSelector(SimpTreasuryGuard.BothSignersMustStay.selector)
        );
        exec(MAIN, SECOND, address(safe), 0, abi.encodeCall(ISafeAdmin.addOwnerWithThreshold, (vm.addr(fresh), 2)));
        exec(MAIN, fresh, address(safe), 0, abi.encodeCall(ISafeAdmin.removeOwner, (_before(second), second, 2)));
        assertEq(safe.getOwners().length, 2);
        exec(MAIN, fresh, friend, 1 ether, "");
        execFails(MAIN, SECOND, friend, "", bytes("GS026"));
    }

    // -------------------------------------------------------- removing the agent

    function test_AgentStaysUnlessEverySignerAgrees() public {
        bytes memory off = abi.encodeCall(ISafeAdmin.setGuard, (address(0)));
        bytes memory err = abi.encodeWithSelector(SimpTreasuryGuard.BadSignature.selector);
        execFails(MAIN, SECOND, address(safe), off, err);
        bytes32 h = txHash(address(safe), 0, off, 0);
        bytes memory s = bytes.concat(sigs(MAIN, SECOND, h), sig(0xBAD, h));
        vm.expectRevert(err);
        submit(address(safe), 0, off, 0, s);
        // Not inside a batch, and not for another agent, whoever signs.
        execBatchFails(pair(address(safe), off, friend, 0, ""), SimpTreasuryGuard.CallNotAllowed.selector);
        bytes memory other = abi.encodeCall(ISafeAdmin.setGuard, (address(dao)));
        s = sigs3(txHash(address(safe), 0, other, 0));
        vm.expectRevert(SimpTreasuryGuard.CallNotAllowed.selector);
        submit(address(safe), 0, other, 0, s);

        s = sigs3(h);
        submit(address(safe), 0, off, 0, s);
        assertEq(abi.decode(safe.getStorageAt(SafeV141.GUARD_SLOT, 1), (address)), address(0));
        assertTrue(guard.removed());
        assertEq(safe.getThreshold(), 2);

        // From here on it is a plain 2 of 3 Safe. Putting the agent back does not
        // bring its protection back, and it says so.
        exec(SECOND, BACKUP, address(safe), 0, abi.encodeCall(ISafeAdmin.setGuard, (address(guard))));
        exec(SECOND, BACKUP, friend, 1 ether, "");
        assertTrue(guard.removed());
    }

    // ------------------------------------------------------------- NFT mover

    function _ids(uint256 from, uint256 count) private pure returns (uint256[] memory ids) {
        ids = new uint256[](count);
        for (uint256 i; i < count; ++i) {
            ids[i] = from + i;
        }
    }

    function _moverReady() private {
        for (uint256 i = 1; i <= 12; ++i) {
            nft.mint(main, i);
        }
        nft.mint(friend, 50);
        exec(MAIN, SECOND, address(safe), 0, "");
        exec(MAIN, BACKUP, address(safe), 0, "");
        vm.prank(main);
        nft.setApprovalForAll(address(mover), true);
    }

    function test_MoverKeepsTheReserve() public {
        _moverReady();
        vm.startPrank(main);
        vm.expectRevert(SimpNftMover.MustKeepMore.selector);
        mover.moveToTreasury(_ids(1, 8), 4);
        vm.expectRevert(abi.encodeWithSelector(SimpNftMover.WrongNumberLeft.selector, 4));
        mover.moveToTreasury(_ids(1, 8), 5);
        vm.expectRevert(SimpNftMover.NothingToMove.selector);
        mover.moveToTreasury(new uint256[](0), 12);
        mover.moveToTreasury(_ids(1, 3), 9); // in parts
        mover.moveToTreasury(_ids(4, 4), 5);
        assertEq(nft.balanceOf(main), 5);
        assertEq(nft.balanceOf(address(safe)), 7);
    }

    function test_MoverServesOnlyTheMainWallet() public {
        _moverReady();
        vm.prank(friend);
        nft.setApprovalForAll(address(mover), true);
        address[3] memory others = [friend, second, address(safe)];
        for (uint256 i; i < 3; ++i) {
            vm.prank(others[i]);
            vm.expectRevert(SimpNftMover.OnlyMainWallet.selector);
            mover.moveToTreasury(_ids(1, 1), 11);
        }
        vm.prank(main);
        vm.expectRevert("not the owner's"); // someone else's NFT, though they approved it too
        mover.moveToTreasury(_ids(50, 1), 12);
    }

    function test_MoverWaitsUntilEveryKeyHasSigned() public {
        for (uint256 i = 1; i <= 6; ++i) {
            nft.mint(main, i);
        }
        vm.prank(main);
        nft.setApprovalForAll(address(mover), true);
        vm.prank(main);
        vm.expectRevert(SimpNftMover.TreasuryNotTestedYet.selector);
        mover.moveToTreasury(_ids(1, 1), 5);
        exec(MAIN, SECOND, address(safe), 0, "");
        assertTrue(guard.hasSigned(main) && guard.hasSigned(second) && !guard.hasSigned(backup));
        vm.prank(main);
        vm.expectRevert(SimpNftMover.TreasuryNotTestedYet.selector); // the backup key may be a dead one
        mover.moveToTreasury(_ids(1, 1), 5);
        exec(MAIN, BACKUP, address(safe), 0, "");
        vm.prank(main);
        mover.moveToTreasury(_ids(1, 1), 5);
        assertEq(nft.ownerOf(1), address(safe));
    }
}

interface ISafeAdmin {
    function setGuard(address) external;
    function changeThreshold(uint256) external;
    function addOwnerWithThreshold(address, uint256) external;
    function removeOwner(address, address, uint256) external;
    function swapOwner(address, address, address) external;
    function execTransactionFromModule(address, uint256, bytes calldata, uint8) external returns (bool);
}
