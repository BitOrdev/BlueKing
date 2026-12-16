export default function NetworkMenu() {
  return (
    <div className="network-switch" id="headerModeGroup">
      <button
        type="button"
        className="network-switch-trigger"
        id="networkSwitch"
        data-selected-mode="free"
        aria-label="Game mode: Free Play"
        aria-haspopup="menu"
        aria-expanded="false"
        aria-controls="networkMenu"
      >
        <span className="network-mode-icon" aria-hidden="true">
          <img id="networkModeIcon" src="/logo.webp" alt="" />
        </span>
        <span id="networkModeLabel">Free Play</span>
        <span className="network-chevron" aria-hidden="true" />
      </button>
      <div
        className="network-menu"
        id="networkMenu"
        role="menu"
        aria-label="Select game mode"
        hidden
      >
        <button
          type="button"
          className="network-option"
          role="menuitemradio"
          data-mode="mainnet"
          aria-checked="false"
          tabIndex={-1}
        >
          <span className="network-option-icon mainnet-icon" aria-hidden="true">
            <img src="/base-mark.png" alt="" />
          </span>
          <span className="network-option-copy">
            <strong>Mainnet</strong>
            <small id="mainnetModeLabel">Base · verification pending</small>
          </span>
          <span className="network-option-check" aria-hidden="true">
            ✓
          </span>
        </button>
        <button
          type="button"
          className="network-option"
          role="menuitemradio"
          data-mode="testnet"
          aria-checked="false"
          tabIndex={-1}
        >
          <span className="network-option-icon testnet-icon" aria-hidden="true">
            <img src="/base-mark.png" alt="" />
          </span>
          <span className="network-option-copy">
            <strong>Testnet</strong>
            <small id="paidModeLabel">Base Sepolia · test USDC</small>
          </span>
          <span className="network-option-check" aria-hidden="true">
            ✓
          </span>
        </button>
        <button
          type="button"
          className="network-option selected"
          role="menuitemradio"
          data-mode="free"
          aria-checked="true"
          tabIndex={-1}
        >
          <span className="network-option-icon free-icon" aria-hidden="true">
            <img src="/logo.webp" alt="" />
          </span>
          <span className="network-option-copy">
            <strong>Free Play</strong>
            <small>No entry fee</small>
          </span>
          <span className="network-option-check" aria-hidden="true">
            ✓
          </span>
        </button>
      </div>
    </div>
  );
}
