// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
/// @dev Local EVM tests only; NOT Circle USDC and not deployed by production script.
contract TestUSDC is ERC20 {
    constructor() ERC20("BlueKing Local Test USDC", "MOCK") {}
    function decimals() public pure override returns (uint8) { return 6; }
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}
