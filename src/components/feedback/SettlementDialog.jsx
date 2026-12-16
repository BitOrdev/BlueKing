export default function SettlementDialog() {
  return (
    <dialog
      id="settlementDialog"
      className="settlement-dialog"
      aria-labelledby="settlementTitle"
    >
      <div className="settlement-inner">
        <button
          className="close"
          id="closeSettlement"
          aria-label="Close settlement"
        >
          ×
        </button>
        <div className="settlement-icon" id="settlementIcon" aria-hidden="true">
          ◷
        </div>
        <h2 id="settlementTitle">Match Settlement</h2>
        <div id="settlementState" className="settlement-status" role="status" />
        <p id="settlementDetail" />
        <div className="settlement-summary">
          <div className="settlement-winner">
            <span>Winner</span>
            <div>
              <strong id="settlementWinner" />
              <small id="settlementWinnerWallet" />
            </div>
          </div>
          <div>
            <span>Match pool</span>
            <b id="settlementPot" />
          </div>
          <div>
            <span id="settlementPrizeLabel">Winner’s prize (95%)</span>
            <b id="settlementPrize" />
          </div>
          <div>
            <span id="settlementFeeLabel">Platform fee (5%)</span>
            <b id="settlementFee" />
          </div>
        </div>
        <p className="settlement-meta">Base Sepolia · Test USDC only</p>
        <div id="settlementNotice" aria-live="polite" />
        <div className="result-actions">
          <button className="btn primary wide" id="settlementSubmit" hidden>
            Confirm settlement in wallet
          </button>
          <button className="btn outline wide" id="settlementRefresh">
            Refresh status
          </button>
          <a
            id="settlementTx"
            className="text-btn settlement-link"
            href="#"
            target="_blank"
            rel="noopener noreferrer"
            hidden
          >
            View settlement transaction on BaseScan
          </a>
          <button className="btn subtle wide" id="settlementClose">
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}
