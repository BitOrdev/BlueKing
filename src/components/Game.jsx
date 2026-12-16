import GameShell from "./GameShell";
import GameClient from "./GameClient";

// The route-group layout keeps the game shell mounted across both pages.
export default function Game() {
  return (
    <>
      <GameShell />
      <GameClient />
    </>
  );
}
