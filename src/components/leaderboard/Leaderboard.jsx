export default function Leaderboard() {
  return (
    <section id="leaderboardView" hidden aria-labelledby="leaderboardTitle">
      <div className="page-head leaderboard-head">
        <div>
          <div className="breadcrumb">BLUEKING / RANKINGS</div>
          <h1 id="leaderboardTitle">
            Leaderboard<span>.</span>
          </h1>
          <p id="rankExplanation">
            Ranked paid matches only on Testnet. Every 1 tUSDC of the 5%
            platform fee creates 100 points.
          </p>
        </div>
        <button className="btn outline" id="refreshLeaderboard">
          ↻ Refresh
        </button>
      </div>
      <div className="ranking-summary">
        <article className="card stat-card">
          <span className="stat-icon">♛</span>
          <div>
            <span>Your rank</span>
            <strong id="myRank">—</strong>
          </div>
        </article>
        <article className="card stat-card">
          <span className="stat-icon">★</span>
          <div>
            <span>Your points</span>
            <strong id="myPoints">—</strong>
          </div>
        </article>
        <article className="card stat-card">
          <span className="stat-icon">✓</span>
          <div>
            <span>Paid wins / losses</span>
            <strong id="myWins">—</strong>
          </div>
        </article>
      </div>
      <div className="leaderboard-grid">
        <section className="card ranking-card">
          <div className="ranking-card-header">
            <div>
              <h2>Ranked players</h2>
              <p id="rankScope">Testnet · All-time top 100</p>
            </div>
            <span className="rank-rule">80% win · 20% loss</span>
          </div>
          <div className="rank-table-wrap">
            <table className="rank-table">
              <thead>
                <tr>
                  <th scope="col">Rank</th>
                  <th scope="col">Player</th>
                  <th scope="col">Played</th>
                  <th scope="col">Wins</th>
                  <th scope="col">Losses</th>
                  <th scope="col">Entry volume</th>
                  <th scope="col">Points</th>
                </tr>
              </thead>
              <tbody id="rankRows" />
            </table>
          </div>
          <div className="rank-state" id="rankState" role="status">
            Loading rankings…
          </div>
        </section>
        <aside className="card ranking-info">
          <span className="rank-illustration" aria-hidden="true">
            ♛
          </span>
          <h2 id="rankTitle">Testnet rankings</h2>
          <p>
            The match points pool equals the 5% platform fee × 100 points per
            fee USDC. The winner receives 80% of the pool; losing players share
            the remaining 20%. Free and practice matches are not ranked.
          </p>
          <p className="rank-note">
            Four-player matches split the losing share equally, with any extra
            whole points assigned by seat order.
          </p>
          <p className="rank-note">
            Your points follow your verified wallet address, even when you
            change browsers.
          </p>
          <button className="btn primary wide" id="rankPlay">
            Play Testnet match
          </button>
          <button className="btn outline wide" id="rankWallet">
            Connect wallet
          </button>
        </aside>
      </div>
    </section>
  );
}
