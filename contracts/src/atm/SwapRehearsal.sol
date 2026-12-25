// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface ICoin {
    function approve(address spender, uint256 amount) external returns (bool);
    function allowance(address owner, address spender) external view returns (uint256);
    function balanceOf(address owner) external view returns (uint256);
}

/// Never deployed. The site hands this code to a Monad node for the length of one read-only call, in
/// the place of the visitor's own wallet, to see what an ATM swap would do before anybody signs it:
/// approve exactly what is swapped, swap, and count what came and what went.
contract SwapRehearsal {
    /// @return got MON that arrived
    /// @return spent coins that left
    /// @return left what the exchange could still take afterwards
    function run(ICoin coin, uint256 amount, address exchange, bytes calldata swap)
        external
        returns (uint256 got, uint256 spent, uint256 left)
    {
        uint256 mon = address(this).balance;
        uint256 coins = coin.balanceOf(address(this));
        coin.approve(exchange, amount);
        (bool ok, bytes memory why) = exchange.call(swap);
        if (!ok) {
            assembly {
                revert(add(why, 32), mload(why))
            }
        }
        return (address(this).balance - mon, coins - coin.balanceOf(address(this)), coin.allowance(address(this), exchange));
    }

    receive() external payable {}
}
