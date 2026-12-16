export default function FundingGate() {
  return (
    <div id="fundingGate" className="funding-gate" hidden>
      <section className="gate-panel" aria-labelledby="gateTitle">
        <div className="gate-top">
          <span className="gate-lock" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <rect x="5" y="10" width="14" height="11" rx="3" />
              <path d="M8 10V7a4 4 0 0 1 8 0v3" />
              <circle cx="12" cy="15" r="1" />
            </svg>
          </span>
          <span className="gate-timer" id="gateTimer">
            15:00
          </span>
        </div>
        <h3 id="gateTitle">Match locked</h3>
        <p id="gateDescription">
          Confirm each player&apos;s test USDC deposit to unlock the board.
        </p>
        <div className="gate-progress-head">
          <b id="gateCount">0 / 2 paid</b>
          <span id="gateEntry">1 tUSDC each</span>
        </div>
        <div className="gate-progress" id="gateProgress" aria-hidden="true" />
        <div
          className="gate-seats"
          id="gateSeats"
          aria-label="Player funding status"
        />
        <button className="btn primary wide" id="gateAction">
          Approve &amp; deposit
        </button>
        <button
          className="btn outline wide gate-secondary"
          id="gateReuse"
          hidden
        >
          Refund &amp; create new room
        </button>
        <button className="gate-leave" id="gateLeave" hidden>
          Leave without deposit
        </button>
        <button className="gate-refresh" id="gateRefresh" type="button">
          Refresh deposit status
        </button>
      </section>
    </div>
  );
}
