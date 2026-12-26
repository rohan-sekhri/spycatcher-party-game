declare const __GAME_SERVER__: string;
// Local Vite proxies API calls. The published game calls the Worker directly.
const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
export const endpoint = (local ? "" : __GAME_SERVER__) + "/api/game";
