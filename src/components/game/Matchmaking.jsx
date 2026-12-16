import { PUBLIC_CONFIG } from "../../config/public.js";

export default function Matchmaking() {
  return (
    <aside className="left-panel card">
      <div className="card-head">
        <div className="kicker">MATCHMAKING</div>
        <h2>Find a match</h2>
      </div>
      <label className="fieldlabel">Players</label>
      <div className="switch-group" id="sizeGroup">
        <button className="selected" data-size="2">
          <span className="people">♟ ♟</span>2 players
        </button>
        <button data-size="4">
          <span className="people">♟ ♟ ♟ ♟</span>4 players
        </button>
      </div>
      <div id="mainnetPreview" className="mainnet-preview" hidden>
        <div className="mainnet-preview-title">
          <span className="mainnet-lock" aria-hidden="true">
            ◷
          </span>
          <strong>Mainnet unavailable</strong>
        </div>
        <p id="mainnetReason">Verifying the deployed Mainnet escrow.</p>
        <p id="mainnetRpcStatus" hidden />
        <p id="mainnetWalletStatus" hidden aria-live="polite" />
        <a
          id="mainnetEscrow"
          className="text-btn"
          href={PUBLIC_CONFIG.mainnet.explorer + "/address/" + PUBLIC_CONFIG.mainnet.escrow}
          target="_blank"
          rel="noopener noreferrer"
        >
          View escrow on BaseScan
        </a>
        <button type="button" className="btn outline wide" id="checkMainnet">
          Retry connection
        </button>
      </div>
      <div id="paidPreview" hidden>
        <label className="fieldlabel" id="entryLabel">
          Entry amount (test USDC)
        </label>
        <div className="entry-values" id="entryValues">
          <button data-entry="1" className="selected">
            $1
          </button>
          <button data-entry="5">$5</button>
          <button data-entry="10">$10</button>
          <button data-entry="100">$100</button>
        </div>
        <div className="prize-preview">
          <span id="prizeLabel">Winner’s testnet prize</span>
          <b id="prizeValue">$1.90</b>
          <small id="prizeFeeLabel">5% platform fee · test tokens only</small>
          <div className="ranked-entry">
            <span>★</span>
            <span id="pointsPool">10 match points</span>
          </div>
          <small id="pointsFee">0.10 tUSDC platform fee</small>
          <small id="pointsSplit">Win +8 · Loss +2</small>
          <small className="testnet-network-note">
            <img src="/base-mark.png" alt="" />
            <span id="testnetStatus">Checking escrow configuration…</span>
          </small>
        </div>
      </div>
      <label className="fieldlabel" htmlFor="nickname">
        Nickname
      </label>
      <input
        className="input"
        id="nickname"
        maxLength={22}
        placeholder="Enter your nickname"
        autoComplete="off"
      />
      <button className="btn primary large" id="findMatch">
        Find match
      </button>
      <button className="btn outline wide" id="practice">
        Practice vs. AI
      </button>
      <div className="divider" />
      <button className="plain-action" id="createRoom">
        <span className="small-icon">＋</span> Create private room
      </button>
      <button className="plain-action" id="joinRoom">
        <span className="small-icon">↳</span> Join with room code
      </button>
      <div className="lobby-box" id="lobbyBox" hidden>
        <div className="kicker">ROOM CODE</div>
        <div className="code-line">
          <b id="roomCode" />
          <button className="small-btn" id="copyCode">
            Copy
          </button>
        </div>
        <p id="lobbyDescription" />
        <button className="btn outline wide" id="leaveRoom">
          Leave room
        </button>
      </div>
    </aside>
  );
}
