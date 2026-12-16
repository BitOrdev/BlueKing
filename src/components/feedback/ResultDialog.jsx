export default function ResultDialog() {
  return (
    <dialog
      id="resultDialog"
      className="result-dialog"
      aria-labelledby="resultTitle"
    >
      <div className="result-inner">
        <div id="confetti" aria-hidden="true" />
        <button className="close" id="closeResult" aria-label="Close result">
          ×
        </button>
        <div id="resultMedal" className="result-medal" aria-hidden="true">
          ♛
        </div>
        <h2 id="resultTitle" />
        <p id="resultText" />
        <div id="resultPoints" className="result-points" />
        <p
          id="resultSettlementNotice"
          className="settlement-return-note"
          role="status"
          hidden
        >
          Settlement confirmed. Returning to lobby…
        </p>
        <div className="result-actions">
          <button className="btn primary wide" id="resultSettlement" hidden>
            Match Settlement
          </button>
          <button className="btn outline wide" id="resultContinue">
            Continue
          </button>
          <button className="btn outline wide" id="resultLeaderboard">
            View leaderboard
          </button>
        </div>
      </div>
    </dialog>
  );
}
