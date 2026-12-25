// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title SimpShop: pay the Simp treasury in MON and leave a receipt
/// @notice Every payment goes on to the treasury in the same transaction, so this contract never
///         holds MON between transactions. It only writes down who paid, how much and for what:
///         the website reads that receipt from the chain and hands the goods over.
///
///         - Immutable: no owner, no admin, no pause, no upgrade. The treasury is fixed for good
///           when the contract is created.
///         - No prices here. What a payment buys is worked out by the website from the amount, so
///           the goods (game points, a week on the billboard) are only as good as the website's word.
///         - A plain transfer of MON to this address is refused: it would not say what it is for.
contract SimpShop {
    /// @notice where every payment goes
    address public immutable treasury;

    /// @param buyer   the wallet that called `buy`
    /// @param product keccak256 of the product's name ("spoints", "billboard")
    /// @param ref     the website's number for the order
    /// @param amount  MON paid, in wei
    event Bought(address indexed buyer, bytes32 indexed product, bytes32 indexed ref, uint256 amount);

    error NoTreasury();
    error NothingPaid();
    error TreasuryRefused();

    /// @param treasury_ the treasury Safe. It must already exist: an address with no code (a typo, or
    ///        a treasury that isn't launched yet) would swallow every payment.
    constructor(address treasury_) {
        if (treasury_.code.length == 0) revert NoTreasury();
        treasury = treasury_;
    }

    /// @notice Pay for `product`. All of it reaches the treasury, or nothing happens.
    function buy(bytes32 product, bytes32 ref) external payable {
        if (msg.value == 0) revert NothingPaid();
        emit Bought(msg.sender, product, ref, msg.value);
        (bool ok,) = treasury.call{value: msg.value}("");
        if (!ok) revert TreasuryRefused();
    }
}
