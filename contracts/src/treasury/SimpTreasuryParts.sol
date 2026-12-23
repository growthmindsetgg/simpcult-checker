// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ISafe, SafeV141} from "./ISafe.sol";

/// @title  Simp Cult treasury receiver
/// @notice Lets the treasury accept NFTs and nothing else.
/// @dev    A Safe forwards calls it does not know to this contract. It must never
///         answer `isValidSignature` (ERC-1271): signed messages do not pass the
///         agent, so the second and backup keys alone could approve a marketplace
///         order or a token permit.
contract SimpTreasuryHandler {
    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return 0x150b7a02;
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        return 0xf23a6e61;
    }

    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return 0xbc197c81;
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0x150b7a02 || id == 0x4e2312e0;
    }
}

/// @title  Simp Cult treasury installer
/// @notice Writes the agent into the treasury while the Safe is being created.
/// @dev    `Safe.setup` runs this by delegatecall, once. Called any other way it
///         either reverts or touches only the caller's own storage.
contract SimpTreasurySetup {
    address private immutable _self = address(this);

    event ChangedGuard(address indexed guard);

    error OnlyDuringSetup();

    function installGuard(address guard) external {
        if (address(this) == _self) revert OnlyDuringSetup();
        uint256 slot = SafeV141.GUARD_SLOT;
        assembly ("memory-safe") {
            sstore(slot, guard)
        }
        emit ChangedGuard(guard);
    }
}

interface IAgent {
    function hasSigned(address signer) external view returns (bool);
    function removed() external view returns (bool);
}

interface INftTransfers {
    function transferFrom(address from, address to, uint256 tokenId) external;
    function balanceOf(address owner) external view returns (uint256);
}

/// @title  Simp Cult NFT mover
/// @notice Moves many NFTs from the main wallet to the treasury in one
///         transaction, and always leaves at least `keep` behind.
/// @dev    The main wallet has to approve this contract for the NFT collection
///         first. That approval is only as strong as this code: only the main
///         wallet can call it, and the only place it can send to is the treasury.
contract SimpNftMover {
    INftTransfers public immutable nft;
    address public immutable treasury;
    address public immutable guard;
    address public immutable mainWallet;
    uint256 public immutable keep;

    event Moved(uint256 count, uint256 left);

    error OnlyMainWallet();
    error TreasuryNotTestedYet();
    error TreasuryHasNoAgent();
    error NothingToMove();
    error MustKeepMore();
    error WrongNumberLeft(uint256 left);

    constructor(address nft_, address treasury_, address guard_, address mainWallet_, uint256 keep_) {
        nft = INftTransfers(nft_);
        treasury = treasury_;
        guard = guard_;
        mainWallet = mainWallet_;
        keep = keep_;
    }

    /// @param ids          the NFTs to move
    /// @param expectedLeft how many the main wallet must hold afterwards, or nothing moves
    function moveToTreasury(uint256[] calldata ids, uint256 expectedLeft) external {
        if (msg.sender != mainWallet) revert OnlyMainWallet();
        if (IAgent(guard).removed()) revert TreasuryHasNoAgent();
        // Nothing goes in before every key has shown that it can sign it out again.
        address[] memory signers = ISafe(treasury).getOwners();
        for (uint256 i; i < signers.length; ++i) {
            if (!IAgent(guard).hasSigned(signers[i])) revert TreasuryNotTestedYet();
        }
        if (ids.length == 0) revert NothingToMove();
        if (expectedLeft < keep) revert MustKeepMore();
        for (uint256 i; i < ids.length; ++i) {
            nft.transferFrom(msg.sender, treasury, ids[i]);
        }
        uint256 left = nft.balanceOf(msg.sender);
        if (left != expectedLeft) revert WrongNumberLeft(left);
        emit Moved(ids.length, left);
    }
}
