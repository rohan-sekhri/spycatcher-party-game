# SpyCatcher

An original multiplayer party game for 3–20 players. The conversation happens in the room or on a voice call. Each player uses their own browser.

## Play

1. Create a room and choose a display name. Invite friends using the lobby link, QR code or six-letter room code.
2. Check the names. The host is also a player. Remove extra names or wait for anyone marked away. Start the round.
3. Each person taps to reveal their own card. One person is the spy. Everyone else sees the same location. Cards hide on a second tap, a tab change or after 12 seconds.
4. Once all players have opened their cards, the suggested first player asks someone a question. The person who answers asks the next question. Keep the location secret.
5. The host opens voting. Everyone gets a private vote for someone else. A tie for first place or an incorrect accusation gives the spy the win. A caught spy gets one chance to choose the location. If they miss, the group wins.
6. The host returns everyone to the same lobby for another round. The last 12 locations stay out of the draw.

## Room behavior

The room code grants admission while the lobby is open. Display names are unique within the room. They are not verified identities. A player can recover their seat by opening the same room link in the same browser, as long as its local storage is available. Only send room invites to people you want in the game.

The server checks the current roster before starting, chooses one player and one location, validates the resulting deal, and locks the roster. It derives each private card from the saved round on demand. Versioned writes keep simultaneous actions from overwriting each other. Polling responses never include private cards. The host has the same access to cards as any other player.

A player is marked away after about a minute without a check-in. If the host is offline for 90 seconds, another player can take over. Use End round to recover from a lost seat during play. Rooms expire after 12 hours of inactivity. Expired records are removed in batches as new rooms are created.

## Hosting

[Play SpyCatcher](https://rohan-sekhri.github.io/spycatcher-party-game/) on GitHub Pages. GitHub serves the prebuilt files from `main/docs`. The HTML, scripts, stylesheets, illustrations, fonts and QR generator are in the build. The frontend sends game requests directly to the separate Cloudflare Worker at `https://spycatcher-api.rohan-sekhri.workers.dev/api/game`. The Worker keeps its rooms in the D1 database `spycatcher-rooms`. Both services run independently of the development machine.

The deployment uses the free workers.dev subdomain and requires no paid services. Keep Workers on the Free plan. Cloudflare enforces daily limits across your account. If traffic exceeds the allowance, rooms may stop syncing until the daily reset. Check [Worker limits](https://developers.cloudflare.com/workers/platform/limits/) and [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) for current details. Close unused rooms when finished.

The client checks for changes every 2.5 seconds during active setup, dealing and voting, every 4 seconds during discussion and every 12 seconds in quiet lobbies and results screens after three minutes. Hidden tabs suspend polling. Each player's session is stored in their browser on the Pages origin. New deployments that point to a fresh database require new rooms.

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
npm run dev
```

The deal tests exercise 9,000 rounds. The local integration suite checks concurrency and replay. Vite forwards development requests to the local Worker by default. Set `GAME_SERVER` only to override the local development proxy. The production client and `npm run preview` always use the Worker configured in `vite.config.ts`.

## Update the Worker

Deploy server changes using the Cloudflare account that owns the Worker and database. Sign in with `npx wrangler login --callback-host 127.0.0.1` if needed. Keep Cloudflare credentials out of Git. For a new account only, create the database once with `npx wrangler d1 create spycatcher-rooms --no-update-config` and register a free workers.dev subdomain when prompted.

```sh
npm run worker:deploy
npm run test:worker -- https://spycatcher-api.rohan-sekhri.workers.dev
```

The deployment script looks up the database by name, writes an ignored configuration for the DB binding, checks the bundle, ensures the rooms table and index exist, and deploys the Worker. The live test creates a temporary room, checks cross-origin access from the Pages site, plays a three-person round and removes that room. If changing accounts, update the Worker origin in `vite.config.ts` and the test command. If moving Pages to another hostname, also update the allowed origin in `server/worker.ts` and `tests/cloudflare.mjs`.

## Update GitHub Pages

Run `npm run build` after frontend changes, then commit the source and regenerated `docs` files together. Push the commit to `main` for Pages to publish it. Publishing the frontend never deploys the Worker or changes the database.

## Credits

The rules draw on the social deduction game described in [Bardak’s guide](https://bardakgames.com/blog/how-to-play-spy-game/). SpyCatcher uses original art and lettering. See [third-party notices](public/THIRD-PARTY-NOTICES.txt) for font and dependency licenses.
