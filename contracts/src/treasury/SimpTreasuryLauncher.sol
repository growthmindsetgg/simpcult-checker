// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ISafe, ISafeProxyFactory, SafeV141} from "./ISafe.sol";
import {SimpTreasuryGuard} from "./SimpTreasuryGuard.sol";
import {SimpTreasuryHandler, SimpTreasurySetup, SimpNftMover} from "./SimpTreasuryParts.sol";
import {SimpDAO} from "../SimpDAO.sol";

/// @title  Simp Cult treasury launcher
/// @notice Creates the treasury, its agent, the DAO and the NFT mover in one
///         transaction, checks the result, and is then only an address book.
/// @dev    Everything happens in the constructor. If any check fails, nothing is
///         created. Deploy it through the deterministic CREATE2 deployer: the
///         address then proves both the code and the settings, so anyone can check
///         a treasury without trusting whoever deployed it.
contract SimpTreasuryLauncher {
    struct Settings {
        address mainWallet;
        address secondKey;
        address backupKey; // zero for none
        address nft;
        uint256 keep; // how many NFTs the mover leaves in the main wallet
        bytes32 salt; // makes each attempt's address different
    }

    address public immutable mainWallet;
    address public immutable secondKey;
    address public immutable backupKey;
    address public immutable nft;
    uint256 public immutable keep;
    bytes32 public immutable salt;

    address public immutable treasury;
    address public immutable guard;
    address public immutable handler;
    address public immutable dao;
    address public immutable mover;

    error SafeContractsNotOfficial();
    error BadSigner();
    error BadKeep();
    error CheckFailed();

    constructor(Settings memory s) {
        if (
            SafeV141.SINGLETON_L2.codehash != SafeV141.SINGLETON_L2_CODEHASH
                || SafeV141.PROXY_FACTORY.codehash != SafeV141.PROXY_FACTORY_CODEHASH
                || SafeV141.MULTISEND_CALL_ONLY.codehash != SafeV141.MULTISEND_CALL_ONLY_CODEHASH
        ) revert SafeContractsNotOfficial();
        // The Safe itself refuses zero addresses and repeated signers.
        if (s.mainWallet == address(0) || s.secondKey == address(0) || s.nft.code.length == 0) revert BadSigner();
        if (s.keep == 0) revert BadKeep();

        mainWallet = s.mainWallet;
        secondKey = s.secondKey;
        backupKey = s.backupKey;
        nft = s.nft;
        keep = s.keep;
        salt = s.salt;

        address handler_ = address(new SimpTreasuryHandler()); // this contract's nonce 1
        address setup_ = address(new SimpTreasurySetup()); // nonce 2
        // The Safe needs the agent's address and the agent needs the Safe's, so
        // work out where the agent will be: the address made with nonce 3.
        address guard_ =
            address(uint160(uint256(keccak256(abi.encodePacked(bytes2(0xd694), address(this), bytes1(0x03))))));

        address safe = _createSafe(s, setup_, guard_, handler_);
        if (address(new SimpTreasuryGuard(safe, s.mainWallet, handler_)) != guard_) revert CheckFailed();

        treasury = safe;
        guard = guard_;
        handler = handler_;
        dao = address(new SimpDAO(s.nft, safe));
        mover = address(new SimpNftMover(s.nft, safe, guard_, s.mainWallet, s.keep));

        _check(ISafe(safe), s, guard_, handler_);
    }

    function _createSafe(Settings memory s, address setup_, address guard_, address handler_)
        private
        returns (address)
    {
        address[] memory owners = new address[](s.backupKey == address(0) ? 2 : 3);
        owners[0] = s.mainWallet;
        owners[1] = s.secondKey;
        if (owners.length == 3) owners[2] = s.backupKey;
        return ISafeProxyFactory(SafeV141.PROXY_FACTORY)
            .createProxyWithNonce(
                SafeV141.SINGLETON_L2,
                abi.encodeCall(
                    ISafe.setup,
                    (
                        owners,
                        2,
                        setup_,
                        abi.encodeCall(SimpTreasurySetup.installGuard, (guard_)),
                        handler_,
                        address(0),
                        0,
                        payable(address(0))
                    )
                ),
                uint256(s.salt)
            );
    }

    function _check(ISafe safe, Settings memory s, address guard_, address handler_) private view {
        (address[] memory modules,) = safe.getModulesPaginated(address(1), 1);
        if (
            safe.getThreshold() != 2 || safe.nonce() != 0 || modules.length != 0 || !safe.isOwner(s.mainWallet)
                || !safe.isOwner(s.secondKey) || (s.backupKey != address(0) && !safe.isOwner(s.backupKey))
                || safe.getOwners().length != (s.backupKey == address(0) ? 2 : 3)
                || abi.decode(safe.getStorageAt(SafeV141.GUARD_SLOT, 1), (address)) != guard_
                || abi.decode(safe.getStorageAt(SafeV141.HANDLER_SLOT, 1), (address)) != handler_
        ) revert CheckFailed();
    }
}
