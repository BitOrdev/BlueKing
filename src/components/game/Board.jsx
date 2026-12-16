import FundingGate from "./FundingGate";
export default function Board() {
  return (
    <section className="board-panel">
      <div className="board-top">
        <div className="board-title">
          <span className="board-mark">✳︎</span>
          <div>
            <h2>Ludo board</h2>
            <small id="matchLabel">Practice or find a match</small>
          </div>
        </div>
        <button
          id="sound"
          className="icon-btn"
          aria-label="Toggle sound"
          title="Toggle sound"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
          >
            <path d="M4 9h4l5-4v14l-5-4H4zM17 9l4 6m0-6-4 6" />
          </svg>
        </button>
      </div>
      <div className="board-frame">
        <div className="board-stage">
          <div className="board" id="board" aria-label="Ludo game board" />
          <FundingGate />
          <div
            className="kickoff"
            id="kickoff"
            hidden
            role="status"
            aria-live="polite"
          >
            <div className="kickoff-inner">
              <span className="kickoff-icon" aria-hidden="true">
                ✳︎
              </span>
              <strong id="kickoffTitle">Match ready</strong>
              <span id="kickoffDetail">Get ready to roll</span>
              <div
                className="kickoff-number"
                id="kickoffNumber"
                aria-hidden="true"
              >
                3
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="board-bottom">
        <div className="safe-legend">
          <span>★</span> Safe square
        </div>
        <div>
          <span className="mini-pawn" /> Roll a 6 to start
        </div>
        <button className="text-btn" id="boardHelp">
          Game rules
        </button>
      </div>
      <div className="turn-banner" id="turnBanner">
        <span className="banner-icon">◉</span>
        <span>
          <b>Ready when you are</b>
          <small>Choose a match to start playing.</small>
        </span>
      </div>
    </section>
  );
}
