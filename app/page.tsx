import { endpoint } from "./api";
import { followRoom } from "./live";

import { useCallback, useEffect, useRef, useState } from "react";
import { CircleHelp, Clock3, DoorOpen, Eye, LoaderCircle, Plus, UsersRound, X } from "lucide-react";
import { Spark, Wordmark } from "./identity";
import { Overlay, type Dialog } from "./dialogs";
import { Game } from "./room";
import { protocol, type View, type Command, type Action } from "../lib/types";

type Seat = {code:string; token:string};
type Entry = "join"|"create"|"home";
const key = (code:string) => "spycatcher:seat:"+code;
const read = (code:string) => {
  try { return localStorage.getItem(key(code)); } catch { return null; }
};
const remember = (code:string, value?:string) => {
  try {
    if (value) localStorage.setItem(key(code),value);
    else localStorage.removeItem(key(code));
  } catch {}
};
function roomAddress(code?:string) {
  window.history.replaceState(null, "", location.pathname + (code ? "?room="+encodeURIComponent(code) : ""));
}
class ApiError extends Error {
  status: number;
  constructor(status:number, message:string) { super(message); this.status = status; }
}
async function request(cmd: Command): Promise<View> {
  const res = await fetch(endpoint, {
    method:"POST", credentials:"omit", cache:"no-store",
    headers:{"Content-Type":"application/json"}, body: JSON.stringify({...cmd,protocol}),
    signal: AbortSignal.timeout(12000),
  });
  const data = await res.json() as View & {error:string};
  if (!res.ok) throw new ApiError(res.status, data.error);
  return data;
}
const failure = (e:unknown) => e instanceof ApiError ? e.message : "Couldn’t reach the room. Check your connection and try again.";

export default function Home() {
  const [entry,setEntry] = useState<Entry>("home");
  const [seat,setSeat] = useState<Seat|null>(null);
  const [view,setView] = useState<View|null>(null);
  const [name,setName] = useState("");
  const [code,setCode] = useState("");
  const [error,setError] = useState("");
  const [offline,setOffline] = useState(false);
  const [busy,setBusy] = useState(false);
  const [dialog,setDialog] = useState<Dialog|null>(null);
  const locked = useRef(false);
  const pending = useRef<Seat|null>(null);
  const activeSeat = useRef<Seat|null>(null);
  const last = useRef<View|null>(null);
  const live = useRef<ReturnType<typeof followRoom>|null>(null);

  const receive = useCallback((next: View) => {
    if (last.current && next.revision < last.current.revision) return false;
    if (last.current?.phase !== next.phase || last.current?.round !== next.round || last.current?.ballot !== next.ballot) {
      setDialog(prev => prev?.kind === "help" ? prev : null);
      setError("");
      window.scrollTo(0,0);
    }
    // Keep card data out of the room state even on the receiving device.
    const {card: _private, ...publicView} = next;
    last.current = publicView;
    setView(publicView);
    setOffline(false);
    return true;
  }, []);
  const out = useCallback((message = "", forget = true) => {
    if (forget && activeSeat.current) remember(activeSeat.current.code);
    activeSeat.current = last.current = null;
    setSeat(null); setView(null); setEntry("home"); setDialog(null);
    setOffline(false); setError(message); setCode(""); roomAddress();
  }, []);
  useEffect(() => {
    const invite = new URLSearchParams(location.search).get("room")?.trim().toUpperCase();
    if (!invite || !/^[A-Z]{6}$/.test(invite)) return;
    setCode(invite);
    const token = read(invite);
    if (!token) { setEntry("join"); return; }
    const s = {code:invite,token};
    activeSeat.current = s;
    setSeat(s);
  }, []);

  useEffect(() => {
    if (!seat) return;
    let stopped = false;
    const url = new URL(endpoint, location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("room", seat.code);
    url.searchParams.set("v", String(protocol));
    let failures = 0, idleSince = Date.now(), activity = "";
    // A presence heartbeat updates the revision even if nothing changed on screen.
    // Slow idle rooms down without letting a connected player get marked away.
    const nextDelay = () => {
      if (failures) return Math.min(30_000, 2000 * 2 ** Math.min(failures, 4));
      const room = last.current;
      if (!room) return 2500;
      const signature = [room.phase, room.round, room.host, room.seen, room.voted,
        ...room.players.map(p => p.id + p.away)].join("|");
      if (signature !== activity) {
        activity = signature;
        idleSince = Date.now();
      }
      if (Date.now() - idleSince > 180_000 && (room.phase === "lobby" || room.phase === "result")) return 12_000;
      return room.phase === "talk" ? 4000 : 2500;
    };
    const current = () => !stopped && seat === activeSeat.current;
    const stream = followRoom(url,seat.token,state => {
      if (current()) receive(state);
    }, async () => {
      // Keep playing on networks that block WebSockets.
      try {
        const state = await request({...seat,action:"state"});
        failures = 0;
        if (current()) receive(state);
      } catch(e) {
        if (!current()) return;
        failures++;
        if (e instanceof ApiError && [403,404,426].includes(e.status)) {
          out(e.message);
          return;
        }
        setOffline(true);
      }
      return nextDelay();
    });
    live.current = stream;
    return () => {
      stopped = true;
      stream.close();
      live.current = null;
    };
  }, [seat, receive, out]);

  useEffect(() => {
    if (view?.phase !== "talk" || view.remainingMs == null) return;
    // The first device to reach zero asks the server to settle the round.
    // Other clients usually receive the result before their own nudge.
    const timer = setTimeout(()=>live.current?.refresh(), view.remainingMs + Math.random()*350);
    return () => clearTimeout(timer);
  },[view]);

  async function enter(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || entry === "home") return;
    setBusy(true); locked.current = true; setError("");
    const joining = entry === "join";
    const room = joining ? code.toUpperCase() : "";
    try {
      const token = (joining && read(room)) || (pending.current?.code === room && pending.current.token) || crypto.randomUUID();
      pending.current = {code:room,token};
      const next = await request({action:entry,token,name,code:room});
      const s = {code:next.code,token};
      pending.current = null;
      remember(next.code,token);
      activeSeat.current = s; setSeat(s);
      roomAddress(next.code);
      receive(next);
    } catch(e) {setError(failure(e))}
    finally {locked.current = false; setBusy(false)}
  }

  async function act(action:Action, target?:string) {
    if (locked.current || !view || !seat || seat !== activeSeat.current) return;
    locked.current = true; setBusy(true); setError("");
    try {
      const data = await request({...seat,action,target,round:view.round,revision:view.revision,ballot:view.ballot});
      if (seat !== activeSeat.current) return;
      if (action === "leave") {out();return}
      if (receive(data)) return data;
      if (action==="peek" && last.current?.round === data.round &&
          (last.current.phase === "deal" || last.current.phase === "talk")) return data;
    } catch(e) {
      if (seat === activeSeat.current && last.current?.phase === view.phase && last.current?.ballot === view.ballot) {
        setError(failure(e));
        live.current?.refresh();
      }
    } finally {locked.current = false; setBusy(false)}
  }
  function choose(screen:Entry) {
    setEntry(screen); setError(""); setCode(""); roomAddress();
  }
  const front = !seat && entry==="home";
  const errorMessage = error && <div className="error" role="alert"><span>{error}</span>
    <button type="button" className="icon" aria-label="Dismiss" onClick={()=>setError("")}><X size={18}/></button>
  </div>;

  return <main className={"stage " + (front ? "front" : seat ? "inside" : "entry")}>
    <div className="art" aria-hidden="true"/>
    <header className="site-bar">
      {seat && <Wordmark compact/>}
      <button className="guide" onClick={()=>setDialog({kind:"help"})}><CircleHelp size={19} strokeWidth={2.25}/> How to play</button>
    </header>
    <div className="play-area">
      {front ? <div className="menu fade">
        <div className="brand">
          <Spark className="s1"/><Spark className="s2"/><Spark className="s3"/>
          <h1><Wordmark/></h1>
        </div>
        <p className="tagline">One location. One spy. <strong>Trust no one.</strong></p>
        <div className="buttons">
          <button className="btn gold" onClick={()=>choose("create")}><Plus size={25} strokeWidth={2.8}/>Create room</button>
          <button className="btn line" onClick={()=>choose("join")}><DoorOpen size={23} strokeWidth={2.2}/>Join room</button>
        </div>
        <div className="stats"><span><UsersRound/>3–20 players</span><i/><span><Clock3/>1–30 min</span></div>
        {errorMessage}
      </div> : !seat ? <form className="panel fade entry-panel" onSubmit={enter}>
        <button className="icon close" type="button" aria-label="Back to home" onClick={()=>choose("home")}><X/></button>
        <h2>{entry === "join" ? "Join room" : "Create room"}</h2>
        <p>{entry === "join" ? "Use the six letters from your host." : "You’ll host the game and play too."}</p>
        <label>Your name<input placeholder="Enter your name" name="nickname" required maxLength={20} autoComplete="off" value={name}
           onChange={e=>setName(e.target.value)}/></label>
        {entry === "join" && <label>Room code<input type="text" inputMode="text" className="code-input" name="code" autoComplete="off" autoCorrect="off" autoCapitalize="characters"
            placeholder="ABCDEF" value={code} maxLength={6} spellCheck={false} required minLength={6} onChange={e=>setCode(e.target.value.replace(/[^a-z]/gi,"").toUpperCase())}/></label>}
        {errorMessage}
        <button type="submit" className="btn gold" disabled={busy}>{busy && <LoaderCircle className="spin"/>}{entry === "join" ? "Join room" : "Create room"}</button>
      </form> :
      <div className="panel game-panel">
        {offline && <p role="status" className="error">Reconnecting to the room…</p>}
        {errorMessage}
        {view ? <Game key={view.code+"-"+view.round} v={view} act={act} busy={busy} open={setDialog}/> :
        <div className="center"><Eye size={44}/><h2>Rejoining…</h2>
          <button className="quiet" onClick={()=>out("",false)}>Back to home</button></div>}
      </div>}
    </div>
    {dialog && <Overlay dialog={dialog} close={()=>setDialog(null)}/>}
  </main>;
}
