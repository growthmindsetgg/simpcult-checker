// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {TreasuryBase, MockSimpNft} from "../utils/TreasuryBase.sol";
import {SimpShop} from "../../src/shop/SimpShop.sol";

/// @dev Looks like the shop to anyone who only reads the event.
contract LookAlike {
    event Bought(address indexed buyer, bytes32 indexed product, bytes32 indexed ref, uint256 amount);

    function fake(address buyer, bytes32 product, bytes32 ref, uint256 amount) external {
        emit Bought(buyer, product, ref, amount);
    }
}

contract Pusher {
    constructor(address payable to) payable {
        selfdestruct(to);
    }
}

/// @dev Pays twice in one transaction, as a batching wallet can.
contract Batcher {
    function both(SimpShop shop, bytes32 product) external payable {
        shop.buy{value: msg.value / 2}(product, "one");
        shop.buy{value: msg.value / 2}(product, "two");
    }
}

/// @notice Review proofs: the shop paying the real Safe treasury (the shop's own tests use stand-ins).
contract ShopReviewTreasuryTest is TreasuryBase {
    event Bought(address indexed buyer, bytes32 indexed product, bytes32 indexed ref, uint256 amount);

    bytes32 constant BILLBOARD = keccak256("billboard");
    SimpShop shop;
    address buyer = makeAddr("buyer");

    function setUp() public {
        vm.warp(1_800_000_000);
        installSafe();
        nft = new MockSimpNft();
        launch(backup, 5);
        shop = new SimpShop(address(safe));
        vm.deal(buyer, 100_000 ether);
    }

    function test_review_the_real_treasury_takes_the_payment() public {
        uint256 before = address(safe).balance;
        vm.prank(buyer);
        uint256 gas = gasleft();
        shop.buy{value: 10_000 ether}(BILLBOARD, "ref");
        emit log_named_uint("gas used by buy()", gas - gasleft());
        assertEq(address(safe).balance - before, 10_000 ether);
        assertEq(address(shop).balance, 0);
    }

    function test_review_one_wei_is_an_advert_payment_to_the_contract() public {
        vm.expectEmit(address(shop));
        emit Bought(buyer, BILLBOARD, "any", 1);
        vm.prank(buyer);
        shop.buy{value: 1}(BILLBOARD, "any");
    }

    function test_review_two_payments_fit_in_one_transaction() public {
        Batcher b = new Batcher();
        uint256 before = address(safe).balance;
        vm.prank(buyer);
        b.both{value: 20_000 ether}(shop, BILLBOARD);
        assertEq(address(safe).balance - before, 20_000 ether);
    }

    function test_review_pushed_mon_stays_and_harms_nobody_else() public {
        new Pusher{value: 1 ether}(payable(address(shop)));
        assertEq(address(shop).balance, 1 ether);
        vm.prank(buyer);
        shop.buy{value: 5 ether}(BILLBOARD, "ref");
        assertEq(address(shop).balance, 1 ether);
    }

    function test_review_a_look_alike_event_carries_its_own_address() public {
        LookAlike l = new LookAlike();
        vm.expectEmit(address(l));
        emit Bought(buyer, BILLBOARD, "ref", 10_000 ether);
        l.fake(buyer, BILLBOARD, "ref", 10_000 ether);
    }
}
