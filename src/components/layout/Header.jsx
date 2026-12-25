/* eslint-disable @next/next/no-html-link-for-pages -- the controller handles history and preserves the mounted game session; native anchors also support direct and modified-click navigation. */
import NetworkMenu from "./NetworkMenu";
import WalletButton from "./WalletButton";
export default function Header() {
  return (
    <header className="topbar">
      <a className="brand" href="/" aria-label="BlueKing home">
        <img src="/logo.webp" alt="" />
        <div>
          Blue<span>King</span>
          <small>ON BASE</small>
        </div>
      </a>
      <nav>
        <a className="navbtn active" id="navPlay" href="/" aria-current="page">
          Play
        </a>
        <a className="navbtn" id="navLeaderboard" href="/leaderboard">
          Leaderboard
        </a>
        <button className="navbtn" id="navRules">
          How to play
        </button>
        <button className="navbtn" id="navHistory">
          History
        </button>
      </nav>
      <div className="wallet-area">
        <NetworkMenu />
        <button
          type="button"
          className="btn swap-btn"
          id="swapBtn"
          aria-haspopup="dialog"
          aria-controls="swapDialog"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M4 7h15m-4-4 4 4-4 4M20 17H5m4-4-4 4 4 4" />
          </svg>
          Swap
        </button>
        <WalletButton />
      </div>
    </header>
  );
}
