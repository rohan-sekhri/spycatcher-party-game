import type { View } from "../lib/types";

// The socket only receives private snapshots. Commands still use a single
// request/response, so reconnecting never resubmits a guess or a vote.
export function followRoom(url: URL, token: string, receive: (v: View) => void,
    fallback: () => Promise<number | undefined>) {
  let connection: WebSocket | undefined;
  let authenticated = false, polling = false, stopped = false, failures = 0;
  let retry: ReturnType<typeof setTimeout>, nextPoll: ReturnType<typeof setTimeout>;
  let watchdog: ReturnType<typeof setTimeout>, pulse: ReturnType<typeof setInterval>;
  const visible = () => !stopped && !document.hidden;
  function clear() {
    clearTimeout(watchdog);
    clearInterval(pulse);
    clearTimeout(retry);
    clearTimeout(nextPoll);
  }
  function disconnect() {
    clear();
    const old = connection;
    connection = undefined;
    authenticated = false;
    old?.close();
  }
  async function poll() {
    if (!visible() || authenticated || polling) return;
    clearTimeout(nextPoll);
    polling = true;
    const delay = await fallback();
    polling = false;
    if (visible() && !authenticated && delay) nextPoll = setTimeout(poll,delay);
  }
  function lost() {
    disconnect();
    if (!visible()) return;
    void poll();
    retry = setTimeout(connect, Math.min(60_000, 1500 * 2 ** Math.min(failures++,6)) + Math.random()*500);
  }
  function refresh() {
    if (!visible()) return;
    if (!authenticated || connection?.readyState !== WebSocket.OPEN) {
      void poll();
      return;
    }
    clearTimeout(watchdog);
    connection.send(".");
    watchdog = setTimeout(lost,8_000);
  }
  function connect() {
    if (!visible() || connection) return;
    try {
      const ws = connection = new WebSocket(url);
      watchdog = setTimeout(lost,5_000);
      ws.onopen = () => { if (ws === connection) ws.send(token); };
      ws.onclose = () => { if (ws === connection) lost(); };
      ws.onmessage = e => {
        if (ws !== connection) return;
        let state: View;
        try { state = JSON.parse(e.data); } catch { lost(); return; }
        clearTimeout(watchdog);
        clearTimeout(nextPoll);
        // Frequent pushes must not suppress this seat’s own presence signal.
        if (!authenticated) pulse = setInterval(refresh,25_000);
        authenticated = true;
        failures = 0;
        receive(state);
      };
    } catch { lost(); }
  }
  function resume() {
    disconnect();
    if (visible()) connect();
  }
  function suspend() { disconnect(); }
  connect();
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("online", resume);
  window.addEventListener("pagehide", suspend);
  window.addEventListener("pageshow", connect);
  return {refresh, close() {
    stopped = true;
    disconnect();
    document.removeEventListener("visibilitychange", resume);
    window.removeEventListener("online", resume);
    window.removeEventListener("pagehide", suspend);
    window.removeEventListener("pageshow", connect);
  }};
}
