import { useEffect, useRef, useState } from "react";
import { Check, CheckCircle2, Clock3, Copy, Crown, Eye, EyeOff, Fingerprint, HatGlasses, LoaderCircle, LogOut, MapPin, QrCode, UserMinus, UsersRound, Vote } from "lucide-react";
import type { Action, Card, View } from "../lib/types";
import type { Dialog } from "./dialogs";

type Props = {v:View; busy:boolean; act:(action:Action,target?:string)=>Promise<View|undefined>; open:(dialog:Dialog)=>void};
type Player = View["players"][number];

function Invite({v, open}: Pick<Props,"v"|"open">) {
  const [copied,setCopied] = useState(false);
  const url = new URL("?room="+v.code, window.location.href).href;
  const share = () => open({kind:"share",url,code:v.code});
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(()=>setCopied(false),2200);
    } catch {share()}
  }
  return <div className="invite">
    <div className="eyebrow">Room code</div>
    <h2 className="code">{v.code}</h2>
    <div className="pair">
      <button className="small-btn" onClick={copy}>{copied ? <Check/> : <Copy/>}{copied ? "Copied!" : "Copy link"}</button>
      <button className="small-btn" onClick={share}><QrCode/>QR code</button>
    </div>
  </div>;
}

function Roster({v,busy,act,open}: Props) {
  const isHost = v.me === v.host;
  function remove(p:Player) {
    open({kind:"confirm", title:"Remove player?", details:"Remove "+p.name+" from this room? They can still rejoin in the lobby.",
      label:"Remove", confirm:()=>void act("remove",p.id)});
  }
  return <>
    <div className="roster-title"><UsersRound size={19}/> Players <span>{v.players.length} / 20</span></div>
    <ul className="roster">
      {v.players.map((p,i)=><li key={p.id}>
        <span className={"avatar a"+i%5}>{[...p.name][0].toUpperCase()}</span>
        <span className="name">{p.name} {p.id===v.me && <small>(you)</small>}</span>
        {p.id===v.host && <span className="host"><Crown size={15}/>Host</span>}
        {p.away && <small>Away</small>}
        {isHost && p.id !== v.me && <button className="icon" aria-label={"Remove "+p.name} title={"Remove "+p.name} disabled={busy} onClick={()=>remove(p)}><UserMinus size={17}/></button>}
      </li>)}
    </ul>
  </>;
}

function Clock({elapsed}: {elapsed:number}) {
  const [t,setT] = useState(Math.floor(elapsed/1000));
  useEffect(()=>{
    const start = Date.now()-elapsed;
    const update = ()=>setT(Math.floor((Date.now()-start)/1000));
    update();
    const timer = setInterval(update, 500);
    return ()=>clearInterval(timer);
  },[elapsed]);
  return <div className="timer"><Clock3 size={18}/>{Math.floor(t/60)}:{String(t%60).padStart(2,"0")}</div>;
}

function Secret({v,busy,act}:Props) {
  const [card,setCard] = useState<Card|null>(null);
  const [loading,setLoading] = useState(false);
  const hiddenSince = useRef(0);
  const seen = v.players.find(p => p.id === v.me)?.seen;
  useEffect(()=>{
    const clear = ()=>{hiddenSince.current++; setCard(null)};
    window.addEventListener("blur",clear);
    document.addEventListener("visibilitychange",clear);
    window.addEventListener("pagehide",clear);
    return ()=>{
      window.removeEventListener("blur",clear);
      document.removeEventListener("visibilitychange",clear);
      window.removeEventListener("pagehide",clear);
      hiddenSince.current++;
    };
  },[]);
  useEffect(()=>{
    if (!card) return;
    const timeout = setTimeout(()=>setCard(null),12000);
    return ()=>clearTimeout(timeout);
  },[card]);
  async function peek() {
    if (card) {setCard(null);return}
    const attempt = hiddenSince.current;
    setLoading(true);
    const next = await act("peek");
    setLoading(false);
    if (next?.card && !document.hidden && attempt===hiddenSince.current) {
      setCard(next.card);
      if (!seen) await act("seen");
    }
  }
  return <button className={"secret"+(card ? " shown" : "")} disabled={!card && busy} onClick={peek}>
    {card ? <>
      {card.spy ? <HatGlasses size={38}/> : <MapPin size={36}/>}
      <span className="eyebrow">{card.spy ? "Your role" : "Your location"}</span>
      <strong>{card.spy ? "You’re the spy" : card.location}</strong>
      <span className="reminder">{card.spy ? "Blend in and work out the location." : "Give clues without naming the place."}</span>
      <span className="hint"><EyeOff size={17}/>Tap to hide</span>
    </> : <>
      {loading ? <LoaderCircle className="spin" size={48}/> : <Fingerprint size={54} strokeWidth={1.5}/>}
      <strong>{loading ? "Opening…" : seen ? "View my card" : "Tap to reveal"}</strong>
      <span className="reminder">Keep your screen private.</span>
    </>}
  </button>;
}

function Ballot({v,busy,act}:Props) {
  const [choice, setChoice] = useState("");
  return <div className="center fade">
    <h2>Who’s the spy?</h2>
    {v.myVote ? <>
      <CheckCircle2 className="feature"/>
      <p>You voted for <b>{v.players.find(p=>p.id===v.myVote)?.name}</b>.</p>
      <p className="muted">Waiting for {v.players.filter(p=>!p.voted).map(p=>p.name).join(", ")}.</p>
    </> : <>
      <p>Choose one suspect. A tie lets the spy escape.</p>
      <div className="options">
        {v.players.filter(p=>p.id!==v.me).map(p=>
          <button key={p.id} className="option" aria-pressed={choice===p.id} onClick={()=>setChoice(p.id)}>{p.name}{choice===p.id && <Check size={18}/>}</button>)}
      </div>
      <button className="btn gold" disabled={busy || !choice} onClick={()=>void act("cast",choice)}><Vote size={21}/>Lock in vote</button>
    </>}
    <p className="status" aria-live="polite">{v.voted} of {v.players.length} votes in</p>
  </div>;
}

function LastGuess({v,busy,act}:Props) {
  const [guess,setGuess] = useState("");
  return <div className="center fade">
    <HatGlasses className="feature"/>
    {v.me===v.caught ? <>
      <h2>They caught you!</h2>
      <p>Guess the location to steal the win. You have one try.</p>
      <label className="select">Your guess
        <select value={guess} onChange={e=>setGuess(e.target.value)}>
          <option value="" disabled>Choose a location</option>
          {v.locations?.map(x=><option key={x}>{x}</option>)}
        </select>
      </label>
      <button className="btn gold" disabled={!guess||busy} onClick={()=>void act("guess", guess)}>Submit guess</button>
    </> : <>
      <h2>Spy caught!</h2>
      <p><b>{v.players.find(p=>p.id===v.caught)?.name}</b> is the spy. They have one chance to guess the location.</p>
      <p className="status">Waiting for their guess…</p>
    </>}
  </div>;
}

function Results({v,busy,act}:Props) {
  const r = v.result!;
  const name = (id:string)=>v.players.find(x=>x.id===id)?.name;
  return <div className="center fade">
    {r.winner==="spy" ? <HatGlasses className="feature"/> : <UsersRound className="feature"/>}
    <h2>{r.winner==="spy" ? "The spy wins!" : "The group wins!"}</h2>
    <p>{!r.accused ? "The vote was tied. The spy got away." :
      r.accused!==r.spy ? <>The group accused <b>{name(r.accused)}</b>, who was innocent.</> :
      r.winner==="spy" ? "You caught the spy, but they guessed the location!" :
      <>The spy guessed <b>{r.guess}</b> and missed.</>}</p>
    <div className="reveal">
      <div><HatGlasses/>Spy <b>{name(r.spy)}</b></div>
      <div><MapPin/>Location <b>{r.location}</b></div>
    </div>
    <details>
      <summary>Vote totals</summary>
      {v.players.map(p=><div className="tally" key={p.id}>{p.name}<b>{r.counts[p.id]||0}</b></div>)}
    </details>
    {v.host===v.me ? <button className="btn gold" disabled={busy} onClick={()=>void act("reset")}>Back to lobby</button> :
      <p className="status">Waiting for {name(v.host)} to reopen the lobby.</p>}
  </div>;
}

export function Game(props:Props) {
  const {v,act,busy,open} = props;
  const host = v.me===v.host;
  const hostName = v.players.find(p=>p.id===v.host)?.name;
  const me = v.players.find(p=>p.id===v.me)!;
  const count = v.players.length;
  const blocked = v.players.some(p=>p.away);
  const need = 3-count;
  const lobby = v.phase==="lobby";
  return <>
    {!lobby && <div className="round-header"><span>Round {v.round}</span><b>{me.name}</b></div>}
    {lobby ? <div className="fade">
      <Invite {...props}/>
      <Roster {...props}/>
      <div className="lobby-actions">
        <p className="status" aria-live="polite">{need>0 ? "Waiting for "+need+" more player"+(need===1?"":"s")+"…" :
          blocked ? "Away players need to reconnect or be removed." : host ? "Everyone here? Check the names before you start." : "Waiting for "+hostName+" to start the round."}</p>
        {host && <button className="btn gold" disabled={busy||need>0||blocked} onClick={()=>void act("start")}>Start round</button>}
      </div>
    </div> : v.phase==="deal" || v.phase==="talk" ? <div className="center">
      <h2>{v.phase==="deal" ? "Your secret card" : "Question time"}</h2>
      {v.phase==="talk" && <><Clock elapsed={v.elapsed || 0}/>
        <p><b>{v.players.find(p=>p.id===v.first)?.name}</b> asks first. Answer out loud, then ask another player a question.</p></>}
      <Secret {...props}/>
      {v.phase==="deal" ? <>
        <p className="status" aria-live="polite">{v.seen} of {count} cards opened</p>
        <progress value={v.seen} max={count} aria-label="Cards opened"/>
        {me.seen && <p className="muted">Waiting for {v.players.filter(p=>!p.seen).map(p=>p.name).join(", ")}.</p>}
      </> : <>
        {host ? <button className="btn gold" disabled={busy} onClick={()=>open({kind:"confirm", title:"Ready to vote?",
          details:"Everyone’s card will close. Each player gets one private vote.",label:"Start vote",confirm:()=>void act("vote")})}><Vote size={21}/>Start vote</button> :
        <p className="status">{hostName} will open voting.</p>}
      </>}
    </div> : v.phase==="vote" ? <Ballot {...props}/> : v.phase==="guess" ? <LastGuess {...props}/> : <Results {...props}/>}
    <div className="room-foot">
      {lobby ? <button className="quiet" disabled={busy} onClick={()=>open({kind:"confirm", title:"Leave room?",
        details:host && count>1 ? "Another player will take over as host." : count===1 ? "You’re the last player. This will close the room." : "You can rejoin while the lobby is open.",
        label:"Leave",confirm:()=>void act("leave")})}><LogOut size={16}/>Leave room</button> :
        <small>Room {v.code}</small>}
      {host && !lobby && v.phase!=="result" && <button className="quiet" disabled={busy} onClick={()=>open({kind:"confirm",title:"End this round?",
        details:"Discard this round and return everyone to the lobby. No roles will be revealed.",
        label:"End round",confirm:()=>void act("reset")})}>End round</button>}
      {v.canClaim && <button className="quiet" disabled={busy} onClick={()=>void act("claim")}>Take over as host</button>}
    </div>
  </>;
}
