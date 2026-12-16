export default function PaymentCard() {
  return (
    <section className="card activity-card" id="paymentCard" hidden>
      <div className="card-head">
        <div className="kicker" id="paymentNetworkLabel">
          BASE SEPOLIA · TEST ONLY
        </div>
        <h3>Match escrow</h3>
      </div>
      <div className="payment-status" id="paymentState" />
      <div className="pay-rows">
        <div>
          <span>Prize pool</span>
          <b id="paymentPot" />
        </div>
        <div>
          <span>Winner (95%)</span>
          <b id="paymentPrize" />
        </div>
        <div>
          <span>Platform (5%)</span>
          <b id="paymentFee" />
        </div>
      </div>
      <div className="escrow-progress">
        <span id="paymentFunding" />
        <div className="escrow-track">
          <i id="paymentProgress" />
        </div>
      </div>
      <div className="payment-meta" id="paymentDeadline" />
      <p className="payment-meta">
        Seat wallet: <b id="paymentWallet" />
      </p>
      <button className="btn primary wide" id="depositBtn" hidden>
        Deposit
      </button>
      <button className="btn outline wide" id="checkDepositBtn" hidden>
        Refresh deposit status
      </button>
      <button className="btn primary wide" id="settleBtn" hidden>
        Match Settlement
      </button>
      <button className="btn primary wide" id="refundBtn" hidden>
        Refund
      </button>
      <button className="btn outline wide" id="reuseBtn" hidden>
        Refund &amp; create new room
      </button>
      <p className="payment-meta" id="paymentHint" />
      <a
        className="text-btn"
        id="paymentTx"
        target="_blank"
        rel="noopener noreferrer"
        hidden
      >
        View settlement transaction on BaseScan
      </a>
      <details className="payment-meta">
        <summary>Match reference</summary>
        <code id="paymentMatchId" />
      </details>
      <button className="btn outline wide" id="returnLobby" hidden>
        Return to lobby
      </button>
    </section>
  );
}
