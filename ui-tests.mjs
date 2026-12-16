import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderGameShell } from "./scripts/render-game-shell.mjs";
const lobbyHtml = await renderGameShell();

const header = lobbyHtml.match(/<header[\s\S]*?<\/header>/)?.[0];
assert.ok(
  header?.includes('id="networkSwitch"'),
  "Header includes the network dropdown",
);
assert.match(header, /id="networkSwitch"[^>]*aria-expanded="false"/);
assert.match(header, /id="networkMenu"[^>]*hidden/);
assert.ok(
  header.indexOf('id="networkSwitch"') < header.indexOf('id="walletBtn"'),
);
for (const mode of ["mainnet", "testnet", "free"]) {
  const marker = 'data-mode="' + mode + '"';
  assert.ok(header.includes(marker));
  assert.equal(
    lobbyHtml.split(marker).length - 1,
    1,
    "Network options are header-only",
  );
}
assert.match(header, /data-mode="free"[^>]*aria-checked="true"/);
assert.ok(
  !lobbyHtml.includes('id="modeGroup"'),
  "Matchmaking has no duplicate mode selector",
);
const mark = readFileSync("public/base-mark.png");
assert.deepEqual(
  Array.from(mark.slice(0, 8)),
  [137, 80, 78, 71, 13, 10, 26, 10],
);
assert.match(lobbyHtml, /src="\/base-mark\.png"/);

assert.match(lobbyHtml, /Mainnet unavailable/);
assert.doesNotMatch(lobbyHtml, /Set my two test wallets|Private self-test/);

assert.match(lobbyHtml, /Ranked paid matches only/);
console.log("React game shell passed all UI structure checks.");
