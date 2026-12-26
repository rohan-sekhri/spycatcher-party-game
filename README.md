# SpyCatcher

An original multiplayer party game for 3–20 players. The conversation happens in the room or on a voice call. Each player uses their own browser.

## Play

1. Create a room and choose a display name. Invite friends using the lobby link, QR code or six-letter room code.
2. The host chooses 1–30 minutes in the lobby (8 by default), checks the roster and starts the round.
3. Tap to reveal your private card. One random player is the spy and everyone else sees the same location. The card hides on another tap, after 12 seconds or when you switch apps.
4. Once everyone opens their card, the countdown starts. Ask questions out loud and avoid naming the location. The spy wins when the clock reaches zero.
5. Any active player can tap **Call a vote** during discussion. The spy gets one chance to type a location. **Reveal guess** pauses the clock and shows everyone the spy, their guess and the actual location. Every non-spy, including spectators, privately votes **Accept** or **Reject**. Synonyms can count. Once everyone has voted, the game shows the totals. The spy needs more than half the votes to win. A tie goes to the group.
6. When a player with a location card calls a vote, the clock pauses. Everyone still in the round, including the spy, votes once for someone else. The player with the most votes is out. A tie triggers sudden death. All active players vote again, choosing only among the tied players, until the tie breaks.
7. Catching the spy wins the game for the group. An innocent player who is voted out becomes a spectator. They can still judge the spy’s guess. With two players left, the spy wins immediately. Otherwise the countdown resumes with exactly the time remaining before the vote.
8. The host can return everyone to the lobby for another round. Spectators rejoin automatically. The last 12 locations stay out of the draw.

## Room behavior

The room code grants admission while the lobby is open. Display names are unique within the room. They are not verified identities. A player can recover their seat by opening the same room link in the same browser, as long as its local storage is available. Only send room invites to people you want in the game.

The server checks the current roster before starting, chooses one player and one location, validates the resulting deal, and locks the roster. It derives each private card from the saved round on demand. Versioned writes keep simultaneous actions from overwriting each other. Polling responses never include private cards. The host has the same access to cards as any other player.

The server checks the discussion deadline before applying a move, even after a reconnect. A suspect vote waits for every active player. A location decision waits for every non-spy, including spectators. A disconnected voter can rejoin from the same browser. The host can abandon a stalled round with **End round**.

A player is marked away after about a minute without a check-in. If the host is offline for 90 seconds, another player can take over. Use End round to recover from a lost seat during play. Rooms expire after 12 hours of inactivity. Expired records are removed in batches as new rooms are created.

## Hosting

[Play SpyCatcher](https://rohan-sekhri.github.io/spycatcher-party-game/) on GitHub Pages. GitHub serves the prebuilt files from `main/docs`. The HTML, scripts, stylesheets, illustrations, fonts and QR generator are in the build. The frontend sends game requests directly to the separate Cloudflare Worker at `https://spycatcher-api.rohan-sekhri.workers.dev/api/game`. The Worker keeps its rooms in the D1 database `spycatcher-rooms`. Both services run independently of the development machine.

The deployment uses the free workers.dev subdomain and requires no paid services. Keep Workers on the Free plan. Cloudflare enforces daily limits across your account. If traffic exceeds the allowance, rooms may stop syncing until the daily reset. Check [Worker limits](https://developers.cloudflare.com/workers/platform/limits/) and [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) for current details. Close unused rooms when finished.

Each room uses a [SQLite-backed Durable Object](https://developers.cloudflare.com/durable-objects/platform/pricing/) on Workers Free. The Worker stores game state in D1. Its hibernating WebSockets send each connected player a private view after a change. The browser sends a short presence message every 25 seconds and a final time check when the clock expires. Hidden tabs disconnect and resume with a fresh snapshot. On networks that block WebSockets the client falls back to HTTP polling while retrying the live connection.

For eight players, starting a round, revealing and acknowledging eight cards, calling one vote, casting eight ballots and resetting uses 27 Worker requests in an already connected room. Setup, WebSocket upgrades, browser preflights, more votes, additional peeks, fallback traffic and reconnects are extra. Cloudflare also meters Durable Object messages and D1 usage separately. Each player's session is stored in their browser on the Pages origin.

## Run locally

Use Node.js 24 and npm. The local Worker uses an isolated D1 database under `.wrangler/`.

```sh
npm ci
npm test
npm run db:local
npm run worker:dev
```

In a second terminal, run these commands from the project directory.

```sh
npm run test:worker -- http://127.0.0.1:8787
node tests/multiplayer.mjs http://127.0.0.1:8787
npm run test:live -- http://127.0.0.1:8787
npm run dev
```

The deal tests exercise 9,000 rounds. The local integration suite checks concurrency and replay. Vite forwards development requests to the local Worker by default. Set `GAME_SERVER` only to override the local development proxy. The production client and `npm run preview` always use the Worker configured in `vite.config.ts`.

## Update the Worker

Deploy server changes using the Cloudflare account that owns the Worker and database. Sign in with `npx wrangler login --callback-host 127.0.0.1` if needed. Keep Cloudflare credentials out of Git. For a new account only, create the database once with `npx wrangler d1 create spycatcher-rooms --no-update-config` and register a free workers.dev subdomain when prompted.

```sh
npm run worker:deploy
npm run test:worker -- https://spycatcher-api.rohan-sekhri.workers.dev
npm run test:live -- https://spycatcher-api.rohan-sekhri.workers.dev
```

The deployment script looks up the database by name, writes an ignored configuration for the DB binding, checks the bundle, ensures the rooms table and index exist, and deploys the Worker. The smoke tests create temporary rooms, check cross-origin access and private live updates, play through the voting and guessing rules, then remove the test players. If changing accounts, update the Worker origin in `vite.config.ts` and the test command. If moving Pages to another hostname, also update the allowed origin in `server/worker.ts` and `tests/cloudflare.mjs`.

## Update GitHub Pages

Deploy the Worker before pushing Pages. Older builds can keep playing in their existing rooms with the previous rules. After the update, refresh all devices and start a fresh room for the new rules.

Run `npm run build` after frontend changes, then commit the source and regenerated `docs` files together. Push the commit to `main` for Pages to publish it. Publishing the frontend never deploys the Worker or changes the database.

## Credits

The rules draw on the social deduction game described in [Bardak’s guide](https://bardakgames.com/blog/how-to-play-spy-game/). SpyCatcher uses original art and lettering. See [third-party notices](public/THIRD-PARTY-NOTICES.txt) for font and dependency licenses.
