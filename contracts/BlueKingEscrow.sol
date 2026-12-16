// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @notice TESTNET ONLY. A trusted game server signs player admission and the
/// result of a server-validated game. Anyone can submit the signed result.
/// No prize or fee is paid before the result is settled.
contract BlueKingEscrow is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;
    uint256 public constant CHAIN_ID = 84532;
    uint256 public constant FEE_BPS = 500;
    uint256 public constant BPS = 10_000;
    uint256 public constant MAX_JOIN_WINDOW = 30 minutes;
    uint256 public constant SETTLEMENT_WINDOW = 1 days;
    address public constant FEE_RECIPIENT = address(bytes20(hex"dca349acb71144b738ff6f72c998bc461e5277b3"));
    IERC20 public immutable TOKEN;
    address public immutable ORACLE;

    bytes32 public constant JOIN_TYPEHASH = keccak256("Join(bytes32 matchId,address player,uint8 size,uint96 entry,uint64 joinDeadline)");
    bytes32 public constant RESULT_TYPEHASH = keccak256("Result(bytes32 matchId,address winner)");
    enum Status { Unset, Open, Active, Settled, Cancelled }
    struct Match {
        Status status;
        uint8 size;
        uint96 entry;
        uint64 joinDeadline;
        uint64 settleDeadline;
        address winner;
        address[] participants;
    }
    mapping(bytes32 => Match) private matches;
    mapping(bytes32 => mapping(address => bool)) public deposited;
    mapping(bytes32 => mapping(address => bool)) public refunded;
    error WrongChain();
    error InvalidConfig();
    error InvalidSignature();
    error InvalidState();
    error InvalidPlayer();
    error Expired();
    error IncorrectDeposit();
    event MatchOpened(bytes32 indexed matchId, uint8 size, uint96 entry, uint64 joinDeadline);
    event Joined(bytes32 indexed matchId, address indexed player, uint96 entry);
    event MatchFunded(bytes32 indexed matchId, uint64 settleDeadline);
    event Settled(bytes32 indexed matchId, address indexed winner, uint256 prize, address indexed feeRecipient, uint256 fee);
    event Cancelled(bytes32 indexed matchId);
    event Refunded(bytes32 indexed matchId, address indexed player, uint256 amount);

    constructor(address token, address oracle) EIP712("BlueKing", "1") {
        if (block.chainid != CHAIN_ID) revert WrongChain();
        if (token.code.length == 0 || oracle == address(0)) revert InvalidConfig();
        TOKEN = IERC20(token);
        ORACLE = oracle;
    }

    function allowedEntry(uint96 entry) public pure returns (bool) {
        // Fixed USDC denominations (6 decimals).
        return entry == 1_000_000 || entry == 5_000_000 || entry == 10_000_000 || entry == 100_000_000;
    }

    function getMatch(bytes32 matchId) external view returns (
        uint8 status, uint8 size, uint96 entry, uint64 joinDeadline,
        uint64 settleDeadline, address winner, address[] memory participants
    ) {
        Match storage m = matches[matchId];
        return (uint8(m.status), m.size, m.entry, m.joinDeadline, m.settleDeadline, m.winner, m.participants);
    }

    function joinMatch(bytes32 matchId, uint8 size, uint96 entry, uint64 joinDeadline, bytes calldata signature)
        external nonReentrant
    {
        if (matchId == bytes32(0) || (size != 2 && size != 4) || !allowedEntry(entry)) revert InvalidConfig();
        if (block.timestamp >= joinDeadline || joinDeadline > block.timestamp + MAX_JOIN_WINDOW) revert Expired();
        if (ECDSA.recover(_hashTypedDataV4(keccak256(abi.encode(
            JOIN_TYPEHASH, matchId, msg.sender, size, entry, joinDeadline
        ))), signature) != ORACLE) revert InvalidSignature();
        Match storage m = matches[matchId];
        if (m.status == Status.Unset) {
            m.status = Status.Open;
            m.size = size;
            m.entry = entry;
            m.joinDeadline = joinDeadline;
            emit MatchOpened(matchId, size, entry, joinDeadline);
        }
        if (m.status != Status.Open || m.size != size || m.entry != entry || m.joinDeadline != joinDeadline || m.participants.length >= size) revert InvalidState();
        if (deposited[matchId][msg.sender]) revert InvalidPlayer();
        deposited[matchId][msg.sender] = true;
        m.participants.push(msg.sender);
        uint256 beforeBalance = TOKEN.balanceOf(address(this));
        TOKEN.safeTransferFrom(msg.sender, address(this), entry);
        if (TOKEN.balanceOf(address(this)) - beforeBalance != entry) revert IncorrectDeposit();
        emit Joined(matchId, msg.sender, entry);
        if (m.participants.length == size) {
            m.status = Status.Active;
            m.settleDeadline = uint64(block.timestamp + SETTLEMENT_WINDOW);
            emit MatchFunded(matchId, m.settleDeadline);
        }
    }

    /// @notice Settles the full pot atomically: 95% winner and 5% platform.
    /// A valid server signature is mandatory; replay and non-player winners revert.
    function settleMatch(bytes32 matchId, address winner, bytes calldata signature) external nonReentrant {
        Match storage m = matches[matchId];
        if (m.status != Status.Active) revert InvalidState();
        if (block.timestamp >= m.settleDeadline) revert Expired();
        if (!deposited[matchId][winner]) revert InvalidPlayer();
        if (ECDSA.recover(_hashTypedDataV4(keccak256(abi.encode(RESULT_TYPEHASH, matchId, winner))), signature) != ORACLE) revert InvalidSignature();
        m.status = Status.Settled;
        m.winner = winner;
        uint256 pot = uint256(m.entry) * m.size;
        uint256 fee = pot * FEE_BPS / BPS;
        uint256 prize = pot - fee;
        TOKEN.safeTransfer(winner, prize);
        TOKEN.safeTransfer(FEE_RECIPIENT, fee);
        emit Settled(matchId, winner, prize, FEE_RECIPIENT, fee);
    }

    /// @notice Claim your full deposit after an unfilled lobby expires or
    /// after the settlement window passes. No platform fee on refunds.
    function refund(bytes32 matchId) external nonReentrant {
        Match storage m = matches[matchId];
        if (!deposited[matchId][msg.sender] || refunded[matchId][msg.sender]) revert InvalidPlayer();
        if (m.status == Status.Open) {
            if (block.timestamp < m.joinDeadline) revert InvalidState();
            m.status = Status.Cancelled;
            emit Cancelled(matchId);
        } else if (m.status == Status.Active) {
            if (block.timestamp < m.settleDeadline) revert InvalidState();
            m.status = Status.Cancelled;
            emit Cancelled(matchId);
        } else if (m.status != Status.Cancelled) revert InvalidState();
        refunded[matchId][msg.sender] = true;
        TOKEN.safeTransfer(msg.sender, m.entry);
        emit Refunded(matchId, msg.sender, m.entry);
    }
}
