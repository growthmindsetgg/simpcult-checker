// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {SimpShop} from "../src/shop/SimpShop.sol";

contract Till {
    receive() external payable {}
}

contract ShutTill {}

/// @dev a treasury that calls straight back into the shop while it is being paid
contract GreedyTill {
    SimpShop public shop;
    uint256 public turns;

    function setShop(SimpShop s) external {
        shop = s;
    }

    receive() external payable {
        if (turns < 3) {
            ++turns;
            shop.buy{value: msg.value}("again", "again");
        }
    }
}

/// @dev pushes MON in without a call the shop could refuse
contract Pusher {
    constructor(address to) payable {
        selfdestruct(payable(to));
    }
}

contract SimpShopTest is Test {
    event Bought(address indexed buyer, bytes32 indexed product, bytes32 indexed ref, uint256 amount);

    bytes32 constant SPOINTS = keccak256("spoints");
    address buyer = makeAddr("buyer");
    Till till;
    SimpShop shop;

    function setUp() public {
        till = new Till();
        shop = new SimpShop(address(till));
        vm.deal(buyer, 1_000_000 ether);
    }

    function test_everything_paid_reaches_the_treasury_with_a_receipt() public {
        vm.expectEmit(address(shop));
        emit Bought(buyer, SPOINTS, "order", 50 ether);
        vm.prank(buyer);
        shop.buy{value: 50 ether}(SPOINTS, "order");
        assertEq(address(till).balance, 50 ether);
        assertEq(address(shop).balance, 0);
        assertEq(buyer.balance, 999_950 ether);
    }

    function testFuzz_the_shop_keeps_nothing(uint96 amount, bytes32 product, bytes32 ref) public {
        vm.assume(amount > 0);
        vm.deal(buyer, amount);
        vm.prank(buyer);
        shop.buy{value: amount}(product, ref);
        assertEq(address(till).balance, amount);
        assertEq(address(shop).balance, 0);
    }

    function test_nothing_paid_is_refused() public {
        vm.expectRevert(SimpShop.NothingPaid.selector);
        shop.buy(SPOINTS, "order");
    }

    function test_a_plain_transfer_is_refused() public {
        vm.startPrank(buyer);
        (bool ok,) = address(shop).call{value: 1 ether}("");
        assertFalse(ok);
        (ok,) = address(shop).call{value: 1 ether}(hex"deadbeef");
        assertFalse(ok);
        assertEq(buyer.balance, 1_000_000 ether);
    }

    function test_the_treasury_must_already_exist() public {
        vm.expectRevert(SimpShop.NoTreasury.selector);
        new SimpShop(makeAddr("nobody home"));
        vm.expectRevert(SimpShop.NoTreasury.selector);
        new SimpShop(address(0));
    }

    function test_a_treasury_that_refuses_undoes_the_whole_payment() public {
        SimpShop shut = new SimpShop(address(new ShutTill()));
        vm.prank(buyer);
        vm.expectRevert(SimpShop.TreasuryRefused.selector);
        shut.buy{value: 1 ether}(SPOINTS, "order");
        assertEq(buyer.balance, 1_000_000 ether);
    }

    /// Calling back in only pays the treasury with its own money: each receipt names who really paid.
    function test_calling_back_in_moves_nobody_elses_money() public {
        GreedyTill greedy = new GreedyTill();
        SimpShop s = new SimpShop(address(greedy));
        greedy.setShop(s);
        vm.prank(buyer);
        s.buy{value: 7 ether}(SPOINTS, "order");
        assertEq(greedy.turns(), 3);
        assertEq(address(greedy).balance, 7 ether);
        assertEq(address(s).balance, 0);
        assertEq(buyer.balance, 999_993 ether);
    }

    /// MON forced in stays there: nobody can take it, and it never counts as anyone's payment.
    function test_forced_mon_changes_no_payment() public {
        new Pusher{value: 3 ether}(address(shop));
        assertEq(address(shop).balance, 3 ether);
        vm.prank(buyer);
        shop.buy{value: 2 ether}(SPOINTS, "order");
        assertEq(address(till).balance, 2 ether);
        assertEq(address(shop).balance, 3 ether);
    }
}
