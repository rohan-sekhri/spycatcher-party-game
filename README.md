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

[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) serves the compiled frontend from the `docs` folder on the `main` branch. The intended address is [rohan-sekhri.github.io/spycatcher-party-game/](https://rohan-sekhri.github.io/spycatcher-party-game/). The HTML, script, stylesheet, images, fonts and QR generator are included in the build. Invites preserve the project path.

The live multiplayer service runs separately. The frontend calls the existing public HTTPS endpoint in `vite.config.ts`. Keep that service online for rooms, deals and votes. GitHub Pages publishes static files only. Joining a game from a different domain or browser creates a separate session.

## Development

Use Node.js 24 and npm. The checked-in build is ready to publish without installing anything.

```sh
npm ci
npm test
npm run dev
```

Local development and preview proxy room requests to the hosted server by default. To use your own service, set the `GAME_SERVER` environment variable to its HTTPS origin before starting Vite or compiling the client. The service must allow the Pages origin to make JSON requests. The optional Worker implementation in `server/worker.ts` needs a D1 binding named `DB` with the schema in `server/schema.sql`. The backend is deployed independently from Pages.

Run `npm run build` after frontend changes, then commit the updated source and `docs` together and push the changes to `main`. Run `npm run preview` to check the compiled site locally. The deal tests exercise 9,000 rounds. To run the separate API integration suite against a local Worker, use `node tests/multiplayer.mjs http://127.0.0.1:8787/` with that Worker running.

## Credits

The rules draw on the social deduction game described in [Bardak’s guide](https://bardakgames.com/blog/how-to-play-spy-game/). SpyCatcher uses original art and lettering. See [third-party notices](public/THIRD-PARTY-NOTICES.txt) for font and dependency licenses.
