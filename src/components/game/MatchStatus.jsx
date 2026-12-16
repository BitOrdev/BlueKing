import PaymentCard from "./PaymentCard";
export default function MatchStatus() {
  return (
    <aside className="right-panel">
      <section className="card status-card">
        <div className="card-head">
          <div className="kicker">GAME ROOM</div>
          <h2>Match status</h2>
        </div>
        <div className="status-label" id="statusLabel">
          <span className="neutral-dot" /> Not in a match
        </div>
        <div id="players" className="player-list" />
        <div className="divider" />
        <div className="dice-section">
          <div className="dice" id="dice" aria-label="Dice showing 1" />
          <div className="dice-label">
            <strong id="diceTitle">Your dice</strong>
            <span id="diceHint">Start a match to roll</span>
          </div>
        </div>
        <button className="btn primary wide" id="rollBtn" disabled>
          Roll dice
        </button>
        <div className="timer" id="timer" hidden>
          <span>Turn time</span>
          <b id="timerValue">30s</b>
        </div>
        <button className="btn subtle wide" id="quitGame" hidden>
          Leave match
        </button>
      </section>
      <PaymentCard />
      <section className="card activity-card">
        <div className="card-head">
          <h3>Match activity</h3>
        </div>
        <ul id="activity">
          <li>
            <span className="log-dot" />
            No moves yet.
          </li>
        </ul>
      </section>
    </aside>
  );
}
