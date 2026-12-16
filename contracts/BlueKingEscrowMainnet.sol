// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title BlueKingEscrow
/// @notice USDC escrow and wallet-based paid-match statistics on Base.
/// @dev The game server is trusted to admit players and certify winners.
///      Deploy and test on Base Sepolia before deploying with real funds.
///      This is a new deployment, not an upgrade of an existing contract.
contract BlueKingEscrow is EIP712, ReentrancyGuard, Ownable2Step {
    using SafeERC20 for IERC20;

    uint256 public immutable CHAIN_ID;
    uint256 public constant BASE_MAINNET = 8453;
    uint256 public constant BASE_SEPOLIA = 84532;

    uint256 public constant FEE_BPS = 500;
    uint256 public constant BPS = 10_000;
    uint256 public constant MAX_JOIN_WINDOW = 30 minutes;
    uint256 public constant SETTLEMENT_WINDOW = 1 days;

    // 1 USDC = 100 whole points. USDC has 6 decimals.
    uint256 public constant USDC_UNITS_PER_POINT = 10_000;
    uint256 public constant WINNER_POINTS_BPS = 8_000;

    address public constant FEE_RECIPIENT =
        address(bytes20(hex"F29FEC963C4f7e0F5b2c8dEFa90bEA3bae983d93"));

    IERC20 public immutable TOKEN;
    address public ORACLE;
    bool public joinsPaused;

    bytes32 public constant JOIN_TYPEHASH =
        keccak256("Join(bytes32 matchId,address player,uint8 size,uint96 entry,uint64 joinDeadline)");
    bytes32 public constant RESULT_TYPEHASH =
        keccak256("Result(bytes32 matchId,address winner)");

    enum Status {
        Unset,
        Open,
        Active,
        Settled,
        Cancelled
    }

    struct Match {
        Status status;
        uint8 size;
        uint96 entry;
        uint64 joinDeadline;
        uint64 settleDeadline;
        address winner;
        address[] participants;
    }

    // Packed user statistics. Amounts are raw 6-decimal token units.
    // Points are whole integers, not tokens or a claim to money.
    struct UserStats {
        uint64 totalMatchesJoined;
        uint64 totalMatchesCompleted;
        uint64 totalMatchesWon;
        uint64 totalMatchesLost;

        uint64 totalMatchesCancelled;
        uint64 totalMatchesRefunded;
        uint64 activeMatches;
        uint64 lastPlayedAt;

        uint128 totalDeposited;
        uint128 totalEarned;
        uint128 totalRefunded;
        uint128 totalFeesPaid;

        uint128 totalPoints;
        bytes32 lastMatchId;
    }

    struct SettlementAccounting {
        uint128 feeShare;
        uint256 winnerPoints;
        uint256 loserPoints;
        uint256 remainder;
    }

    mapping(address => UserStats) private _userStats;
    mapping(bytes32 => Match) public matches;
    mapping(bytes32 => mapping(address => bool)) public deposited;
    mapping(bytes32 => mapping(address => bool)) public refunded;

    error WrongChain();
    error InvalidConfig();
    error InvalidSignature();
    error InvalidState();
    error InvalidPlayer();
    error Expired();
    error IncorrectDeposit();
    error JoinsPaused();

    event MatchOpened(
        bytes32 indexed matchId,
        uint8 size,
        uint96 entry,
        uint64 joinDeadline
    );
    event Joined(bytes32 indexed matchId, address indexed player, uint96 entry);
    event MatchFunded(bytes32 indexed matchId, uint64 settleDeadline);
    event Settled(
        bytes32 indexed matchId,
        address indexed winner,
        uint256 prize,
        address indexed feeRecipient,
        uint256 fee
    );
    event Cancelled(bytes32 indexed matchId);
    event Refunded(bytes32 indexed matchId, address indexed player, uint256 amount);

    // 1 = joined, 2 = won, 3 = refunded, 4 = lost, 5 = cancelled.
    event UserStatsUpdated(
        address indexed user,
        bytes32 indexed matchId,
        uint8 action
    );
    event PointsAwarded(
        bytes32 indexed matchId,
        address indexed player,
        uint256 points
    );
    event OracleUpdated(address indexed oldOracle, address indexed newOracle);
    event JoinsPauseUpdated(bool paused);

    /// @param token Official six-decimal USDC contract on the selected network.
    /// @param oracle Address of the trusted ECDSA game-server signer.
    /// @dev For ABI compatibility, the deployer becomes the initial owner.
    constructor(address token, address oracle)
        EIP712("BlueKing", "1")
        Ownable(msg.sender)
    {
        if (block.chainid != BASE_MAINNET && block.chainid != BASE_SEPOLIA) {
            revert WrongChain();
        }
        if (token.code.length == 0 || oracle == address(0)) {
            revert InvalidConfig();
        }
        // The constructor validates decimals, not authenticity. Verify the
        // official USDC address separately before deployment.
        if (IERC20Metadata(token).decimals() != 6) {
            revert InvalidConfig();
        }

        CHAIN_ID = block.chainid;
        TOKEN = IERC20(token);
        ORACLE = oracle;

        emit OracleUpdated(address(0), oracle);
    }

    // ==================== Administration ====================

    /// @notice Rotate the oracle. Use a securely controlled owner account.
    /// @dev Old signatures cease to work unless the old signer is restored.
    ///      The owner can change the trusted game-result signer, not withdraw escrow.
    function setOracle(address newOracle) external onlyOwner {
        if (newOracle == address(0) || newOracle == ORACLE) {
            revert InvalidConfig();
        }
        address oldOracle = ORACLE;
        ORACLE = newOracle;
        emit OracleUpdated(oldOracle, newOracle);
    }

    /// @notice Stop new deposits without blocking settlements or refunds.
    function setJoinsPaused(bool paused) external onlyOwner {
        joinsPaused = paused;
        emit JoinsPauseUpdated(paused);
    }

    // ==================== Match information ====================

    function allowedEntry(uint96 entry) public pure returns (bool) {
        return entry == 1_000_000 ||
            entry == 5_000_000 ||
            entry == 10_000_000 ||
            entry == 100_000_000;
    }

    function getMatch(bytes32 matchId)
        external
        view
        returns (
            uint8 status,
            uint8 size,
            uint96 entry,
            uint64 joinDeadline,
            uint64 settleDeadline,
            address winner,
            address[] memory participants
        )
    {
        Match storage m = matches[matchId];
        return (
            uint8(m.status),
            m.size,
            m.entry,
            m.joinDeadline,
            m.settleDeadline,
            m.winner,
            m.participants
        );
    }

    // ==================== Join match ====================

    function joinMatch(
        bytes32 matchId,
        uint8 size,
        uint96 entry,
        uint64 joinDeadline,
        bytes calldata signature
    ) external nonReentrant {
        if (joinsPaused) revert JoinsPaused();

        if (
            matchId == bytes32(0) ||
            (size != 2 && size != 4) ||
            !allowedEntry(entry)
        ) revert InvalidConfig();

        if (
            block.timestamp >= joinDeadline ||
            joinDeadline > block.timestamp + MAX_JOIN_WINDOW
        ) revert Expired();

        bytes32 digest = _hashTypedDataV4(
            keccak256(
                abi.encode(
                    JOIN_TYPEHASH,
                    matchId,
                    msg.sender,
                    size,
                    entry,
                    joinDeadline
                )
            )
        );
        if (ECDSA.recover(digest, signature) != ORACLE) {
            revert InvalidSignature();
        }

        Match storage m = matches[matchId];
        if (m.status == Status.Unset) {
            m.status = Status.Open;
            m.size = size;
            m.entry = entry;
            m.joinDeadline = joinDeadline;
            emit MatchOpened(matchId, size, entry, joinDeadline);
        }

        if (
            m.status != Status.Open ||
            m.size != size ||
            m.entry != entry ||
            m.joinDeadline != joinDeadline ||
            m.participants.length >= size
        ) revert InvalidState();

        if (deposited[matchId][msg.sender]) revert InvalidPlayer();

        deposited[matchId][msg.sender] = true;
        m.participants.push(msg.sender);

        UserStats storage stats = _userStats[msg.sender];
        stats.totalMatchesJoined += 1;
        stats.totalDeposited += uint128(entry);
        stats.activeMatches += 1;
        stats.lastMatchId = matchId;

        emit UserStatsUpdated(msg.sender, matchId, 1);

        uint256 beforeBalance = TOKEN.balanceOf(address(this));
        TOKEN.safeTransferFrom(msg.sender, address(this), entry);
        uint256 afterBalance = TOKEN.balanceOf(address(this));
        if (afterBalance < beforeBalance || afterBalance - beforeBalance != entry) {
            revert IncorrectDeposit();
        }

        emit Joined(matchId, msg.sender, entry);

        if (m.participants.length == size) {
            m.status = Status.Active;
            m.settleDeadline = uint64(block.timestamp + SETTLEMENT_WINDOW);
            emit MatchFunded(matchId, m.settleDeadline);
        }
    }

    // ==================== Settle match ====================

    /// @notice Anyone may submit a result signed by the current oracle.
    /// @dev A result may be settled only once, before the deadline.
    function settleMatch(
        bytes32 matchId,
        address winner,
        bytes calldata signature
    ) external nonReentrant {
        Match storage m = matches[matchId];

        if (m.status != Status.Active) revert InvalidState();
        if (block.timestamp >= m.settleDeadline) revert Expired();
        if (!deposited[matchId][winner]) revert InvalidPlayer();

        bytes32 digest = _hashTypedDataV4(
            keccak256(abi.encode(RESULT_TYPEHASH, matchId, winner))
        );
        if (ECDSA.recover(digest, signature) != ORACLE) {
            revert InvalidSignature();
        }

        m.status = Status.Settled;
        m.winner = winner;

        uint256 pot = uint256(m.entry) * m.size;
        uint256 fee = pot * FEE_BPS / BPS;
        uint256 prize = pot - fee;

        _recordSettlement(matchId, m, winner, fee, prize);

        TOKEN.safeTransfer(winner, prize);
        TOKEN.safeTransfer(FEE_RECIPIENT, fee);

        emit Settled(matchId, winner, prize, FEE_RECIPIENT, fee);
    }

    function _recordSettlement(
        bytes32 matchId,
        Match storage m,
        address winner,
        uint256 fee,
        uint256 prize
    ) internal {
        SettlementAccounting memory accounting = _settlementAccounting(fee, m.size);

        // Match size is bounded at 2 or 4. No unbounded iteration.
        for (uint256 i = 0; i < m.participants.length; ++i) {
            address player = m.participants[i];
            UserStats storage stats = _userStats[player];

            stats.totalMatchesCompleted += 1;
            stats.activeMatches -= 1;
            stats.totalFeesPaid += accounting.feeShare;
            stats.lastPlayedAt = uint64(block.timestamp);
            stats.lastMatchId = matchId;

            uint256 awarded;
            if (player == winner) {
                stats.totalMatchesWon += 1;
                stats.totalEarned += uint128(prize);
                awarded = accounting.winnerPoints;
                emit UserStatsUpdated(player, matchId, 2);
            } else {
                stats.totalMatchesLost += 1;
                awarded = accounting.loserPoints;
                // Deterministic allocation of indivisible whole points:
                // earlier-joining losers receive one extra until exhausted.
                if (accounting.remainder != 0) {
                    awarded += 1;
                    accounting.remainder -= 1;
                }
                emit UserStatsUpdated(player, matchId, 4);
            }

            stats.totalPoints += uint128(awarded);
            emit PointsAwarded(matchId, player, awarded);
        }
    }

    function _settlementAccounting(uint256 fee, uint8 matchSize)
        internal
        pure
        returns (SettlementAccounting memory accounting)
    {
        // Fee attribution is accounting, not an additional token charge.
        // For the allowed stakes this divides exactly among participants.
        accounting.feeShare = uint128(fee / matchSize);

        // Winner gets 80%; the remaining 20% is shared equally among
        // losers, with minor whole-point remainders allocated by join order.
        uint256 poolPoints = fee / USDC_UNITS_PER_POINT;
        accounting.winnerPoints = poolPoints * WINNER_POINTS_BPS / BPS;
        uint256 loserPool = poolPoints - accounting.winnerPoints;
        uint256 loserCount = uint256(matchSize) - 1;
        accounting.loserPoints = loserPool / loserCount;
        accounting.remainder = loserPool % loserCount;
    }

    // ==================== Refund expired matches ====================

    /// @notice A depositor may recover their own entry after expiration.
    /// @dev Cancelled matches award no points or wins/losses.
    function refund(bytes32 matchId) external nonReentrant {
        Match storage m = matches[matchId];

        if (
            !deposited[matchId][msg.sender] ||
            refunded[matchId][msg.sender]
        ) revert InvalidPlayer();

        if (m.status == Status.Open) {
            if (block.timestamp < m.joinDeadline) revert InvalidState();
            _cancelMatch(matchId, m);
        } else if (m.status == Status.Active) {
            if (block.timestamp < m.settleDeadline) revert InvalidState();
            _cancelMatch(matchId, m);
        } else if (m.status != Status.Cancelled) {
            revert InvalidState();
        }

        refunded[matchId][msg.sender] = true;

        UserStats storage stats = _userStats[msg.sender];
        stats.totalMatchesRefunded += 1;
        stats.totalRefunded += uint128(m.entry);
        stats.lastMatchId = matchId;

        TOKEN.safeTransfer(msg.sender, m.entry);

        emit UserStatsUpdated(msg.sender, matchId, 3);
        emit Refunded(matchId, msg.sender, m.entry);
    }

    function _cancelMatch(bytes32 matchId, Match storage m) internal {
        m.status = Status.Cancelled;

        // Close the match for every depositor exactly once. Unclaimed
        // refunds remain available; claiming one does not decrement again.
        for (uint256 i = 0; i < m.participants.length; ++i) {
            address player = m.participants[i];
            UserStats storage stats = _userStats[player];
            stats.totalMatchesCancelled += 1;
            stats.activeMatches -= 1;
            stats.lastMatchId = matchId;
            emit UserStatsUpdated(player, matchId, 5);
        }

        emit Cancelled(matchId);
    }

    // ==================== User statistics ====================

    /// @notice All recorded paid-match statistics for a specified wallet.
    function getDetailedUserStats(address user)
        external
        view
        returns (UserStats memory)
    {
        return _userStats[user];
    }

    /// @notice Original 8-field getter, kept for existing frontend code.
    /// @dev activeMatches means funded deposits in open or active matches
    ///      until settlement or on-chain cancellation; it is not a count of
    ///      live gameplay sessions. Expired matches close on first refund.
    function getUserStats(address user)
        public
        view
        returns (
            uint256 totalMatchesJoined,
            uint256 totalMatchesWon,
            uint256 totalDeposited,
            uint256 totalEarned,
            uint256 totalRefunded,
            uint256 totalFeesPaid,
            uint256 activeMatches,
            bytes32 lastMatchId
        )
    {
        UserStats storage stats = _userStats[user];
        return (
            stats.totalMatchesJoined,
            stats.totalMatchesWon,
            stats.totalDeposited,
            stats.totalEarned,
            stats.totalRefunded,
            stats.totalFeesPaid,
            stats.activeMatches,
            stats.lastMatchId
        );
    }

    /// @notice ABI-compatible replacement for the original public mapping getter.
    function userStats(address user)
        external
        view
        returns (
            uint256 totalMatchesJoined,
            uint256 totalMatchesWon,
            uint256 totalDeposited,
            uint256 totalEarned,
            uint256 totalRefunded,
            uint256 totalFeesPaid,
            uint256 activeMatches,
            bytes32 lastMatchId
        )
    {
        return getUserStats(user);
    }
}
