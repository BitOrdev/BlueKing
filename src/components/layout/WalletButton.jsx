export default function WalletButton() {
  return (
    <button className="btn wallet" id="walletBtn">
      <img id="walletBrandIcon" className="wallet-brand-icon" alt="" hidden />
      <svg
        id="walletGlyph"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      >
        <rect x="3" y="5" width="18" height="15" rx="3" />
        <path d="M3 9V6l12-3v2m2 8h4" />
        <circle cx="17" cy="13" r="1" />
      </svg>
      <span id="walletLabel">Connect wallet</span>
    </button>
  );
}
