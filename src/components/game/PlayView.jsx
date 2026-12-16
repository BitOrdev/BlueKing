import Matchmaking from "./Matchmaking";
import Board from "./Board";
import MatchStatus from "./MatchStatus";
export default function PlayView() {
  return (
    <div id="playView">
      <div className="page-head">
        <div>
          <div className="breadcrumb">PLAY / LUDO</div>
          <h1>
            Let’s play Ludo<span>.</span>
          </h1>
          <p>Roll the dice, race your pawns home and outplay your friends.</p>
        </div>
        <div className="free-pill" data-mode-status="free">
          <span className="dot" /> Free Play
        </div>
      </div>
      <section className="game-layout">
        <Matchmaking />
        <Board />
        <MatchStatus />
      </section>
    </div>
  );
}
