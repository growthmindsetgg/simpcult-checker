// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ISafe, SafeV141} from "../../src/treasury/ISafe.sol";
import {SimpTreasuryLauncher} from "../../src/treasury/SimpTreasuryLauncher.sol";
import {SimpTreasuryGuard} from "../../src/treasury/SimpTreasuryGuard.sol";
import {SimpNftMover} from "../../src/treasury/SimpTreasuryParts.sol";
import {SimpDAO} from "../../src/SimpDAO.sol";

/// @dev Behaves like the live collection where it matters here: ERC721A's
///      ownership record with a start time that resets on every transfer.
contract MockSimpNft {
    struct TokenOwnership {
        address addr;
        uint64 startTimestamp;
        bool burned;
        uint24 extraData;
    }

    mapping(uint256 => TokenOwnership) private _tokens;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => bool)) public isApprovedForAll;
    address public owner = msg.sender;
    string public baseURI;

    function mint(address to, uint256 id) external {
        _tokens[id] = TokenOwnership(to, uint64(block.timestamp), false, 0);
        ++balanceOf[to];
    }

    function burn(uint256 id) external {
        _tokens[id].burned = true;
    }

    function explicitOwnershipOf(uint256 id) external view returns (TokenOwnership memory) {
        return _tokens[id];
    }

    function ownerOf(uint256 id) external view returns (address) {
        return _tokens[id].addr;
    }

    function setApprovalForAll(address who, bool yes) external {
        isApprovedForAll[msg.sender][who] = yes;
    }

    function transferFrom(address from, address to, uint256 id) public {
        require(_tokens[id].addr == from, "not the owner's");
        require(msg.sender == from || isApprovedForAll[from][msg.sender], "not approved");
        _tokens[id] = TokenOwnership(to, uint64(block.timestamp), false, 0);
        --balanceOf[from];
        ++balanceOf[to];
    }

    function safeTransferFrom(address from, address to, uint256 id) external {
        transferFrom(from, to, id);
        if (to.code.length != 0) {
            (bool ok, bytes memory out) = to.call(
                abi.encodeWithSignature("onERC721Received(address,address,uint256,bytes)", msg.sender, from, id, "")
            );
            require(ok && abi.decode(out, (bytes4)) == 0x150b7a02, "receiver refused");
        }
    }

    function transferOwnership(address to) external {
        require(msg.sender == owner);
        owner = to;
    }

    function setBaseURI(string calldata uri) external {
        require(msg.sender == owner, "not the owner");
        baseURI = uri;
    }
}

abstract contract TreasuryBase is Test {
    struct Call {
        address to;
        uint256 value;
        bytes data;
    }

    uint256 constant MAIN = 0xA11CE;
    uint256 constant SECOND = 0xB0B;
    uint256 constant BACKUP = 0xBAC;
    address main = vm.addr(MAIN);
    address second = vm.addr(SECOND);
    address backup = vm.addr(BACKUP);

    MockSimpNft nft;
    SimpTreasuryLauncher launcher;
    ISafe safe;
    SimpTreasuryGuard guard;
    SimpDAO dao;
    SimpNftMover mover;

    function installSafe() internal {
        vm.etch(SafeV141.SINGLETON_L2, vm.parseBytes(vm.trim(vm.readFile("test/fixtures/SafeL2.hex"))));
        vm.etch(SafeV141.PROXY_FACTORY, vm.parseBytes(vm.trim(vm.readFile("test/fixtures/SafeProxyFactory.hex"))));
        vm.etch(
            SafeV141.MULTISEND_CALL_ONLY, vm.parseBytes(vm.trim(vm.readFile("test/fixtures/MultiSendCallOnly.hex")))
        );
        // The real one locks itself in its constructor by setting a threshold.
        vm.store(SafeV141.SINGLETON_L2, bytes32(uint256(4)), bytes32(uint256(1)));
    }

    function launch(address backup_, uint256 keep) internal {
        launcher = new SimpTreasuryLauncher(
            SimpTreasuryLauncher.Settings(main, second, backup_, address(nft), keep, bytes32(uint256(7)))
        );
        safe = ISafe(launcher.treasury());
        guard = SimpTreasuryGuard(launcher.guard());
        dao = SimpDAO(launcher.dao());
        mover = SimpNftMover(launcher.mover());
    }

    // ------------------------------------------------------------- signing

    function txHash(address to, uint256 value, bytes memory data, uint8 op) internal view returns (bytes32) {
        return safe.getTransactionHash(to, value, data, op, 0, 0, 0, address(0), address(0), safe.nonce());
    }

    function sig(uint256 key, bytes32 hash) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, hash);
        return abi.encodePacked(r, s, v);
    }

    /// @dev Signatures in the order a Safe wants: by signer address, lowest first.
    function sigs(uint256 a, uint256 b, bytes32 hash) internal pure returns (bytes memory) {
        return
            vm.addr(a) < vm.addr(b)
                ? bytes.concat(sig(a, hash), sig(b, hash))
                : bytes.concat(sig(b, hash), sig(a, hash));
    }

    function sigs3(bytes32 hash) internal view returns (bytes memory out) {
        uint256[3] memory k = [MAIN, SECOND, BACKUP];
        for (uint256 i; i < 3; ++i) {
            for (uint256 j; j < 2; ++j) {
                if (vm.addr(k[j]) > vm.addr(k[j + 1])) (k[j], k[j + 1]) = (k[j + 1], k[j]);
            }
        }
        return bytes.concat(sig(k[0], hash), sig(k[1], hash), sig(k[2], hash));
    }

    /// @dev The signer before `owner` in the Safe's linked list.
    function _before(address owner) internal view returns (address) {
        address[] memory list = safe.getOwners();
        for (uint256 i; i < list.length; ++i) {
            if (list[i] == owner) return i == 0 ? address(1) : list[i - 1];
        }
        revert("not a signer");
    }

    function submit(address to, uint256 value, bytes memory data, uint8 op, bytes memory signatures) internal {
        safe.execTransaction(to, value, data, op, 0, 0, 0, address(0), payable(0), signatures);
    }

    function exec(uint256 a, uint256 b, address to, uint256 value, bytes memory data) internal {
        submit(to, value, data, 0, sigs(a, b, txHash(to, value, data, 0)));
    }

    /// @dev Same, expecting this exact error.
    function execFails(uint256 a, uint256 b, address to, bytes memory data, bytes memory err) internal {
        bytes memory s = sigs(a, b, txHash(to, 0, data, 0));
        vm.expectRevert(err);
        submit(to, 0, data, 0, s);
    }

    function pack(Call[] memory calls) internal pure returns (bytes memory) {
        bytes memory all;
        for (uint256 i; i < calls.length; ++i) {
            all = bytes.concat(
                all, abi.encodePacked(uint8(0), calls[i].to, calls[i].value, calls[i].data.length, calls[i].data)
            );
        }
        return abi.encodeWithSignature("multiSend(bytes)", all);
    }

    function pair(address to1, bytes memory d1, address to2, uint256 v2, bytes memory d2)
        internal
        pure
        returns (bytes memory)
    {
        Call[] memory calls = new Call[](2);
        calls[0] = Call(to1, 0, d1);
        calls[1] = Call(to2, v2, d2);
        return pack(calls);
    }

    /// @dev A batch signed by main and one other, so by a pair that can send. Only the
    ///      rule behind this error stops it.
    function execBatchFails(bytes memory batch, bytes4 err) internal {
        bytes memory s = sigs(MAIN, SECOND, txHash(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1));
        vm.expectRevert(err);
        submit(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1, s);
    }

    function execBatch(uint256 a, uint256 b, bytes memory batch) internal {
        submit(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1, sigs(a, b, txHash(SafeV141.MULTISEND_CALL_ONLY, 0, batch, 1)));
    }
}
