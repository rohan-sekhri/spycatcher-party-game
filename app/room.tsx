import { useEffect, useMemo, useRef, useState } from "react";
import { Check, CheckCircle2, Clock3, Copy, Crown, Eye, EyeOff, Fingerprint, HatGlasses, LoaderCircle, LogOut, MapPin, QrCode, UserMinus, UsersRound, Vote, X } from "lucide-react";
import type { Action, Card, Decision, View } from "../lib/types";
import { Countdown, type Dialog } from "./dialogs";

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

function RoundTime({v,busy,act}:Props) {
  const minutes = (m:number)=>m+(m===1?" minute":" minutes");
  return <div className="duration">
    <span id="round-time"><Clock3 size={19}/>Round time</span>
    {v.me===v.host ?
      <select aria-labelledby="round-time" disabled={busy} value={v.minutes}
        onChange={e=>void act("duration",e.target.value)}>
        {Array.from({length:30},(_,i)=><option key={i+1} value={i+1}>{minutes(i+1)}</option>)}
      </select> : <b aria-live="polite">{minutes(v.minutes)}</b>}
  </div>;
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
  return <button className={"secret"+(card ? " shown" : "")} disabled={!card && busy} onClick={peek}
    onBlur={()=>setCard(null)}>
    {card ? <>
      {card.spy ? <HatGlasses size={38}/> : <MapPin size={36}/>}
      <span className="eyebrow">{card.spy ? "Your role" : "Your location"}</span>
      <strong>{card.spy ? "You’re the spy" : card.location}</strong>
      <span className="reminder">{card.spy ? "Outlast the clock or tap Call a vote to guess the location." : "Give clues without naming the place."}</span>
      <span className="hint"><EyeOff size={17}/>Tap to hide</span>
    </> : <>
      {loading ? <LoaderCircle className="spin" size={48}/> : <Fingerprint size={54} strokeWidth={1.5}/>}
      <strong>{loading ? "Opening…" : seen ? "View my card" : "Tap to reveal"}</strong>
      <span className="reminder">Keep your screen private.</span>
    </>}
  </button>;
}

function Tally({players,counts}:{players:Player[]; counts:Record<string,number>}) {
  return <details className="vote-totals">
    <summary>Vote totals</summary>
    {players.map(p=><div className="tally" key={p.id}>{p.name}<b>{counts[p.id]||0}</b></div>)}
  </details>;
}

function LastVote({v}:{v:View}) {
  const vote = v.lastVote!;
  const player = v.players.find(p=>p.id===vote.accused);
  const remaining = v.players.filter(p=>!p.out).length;
  return <div className="vote-summary">
    <p role="status">{player ?
      <><b>{player.name}</b> was innocent and is now a spectator.</> :
      "Nobody was voted out."} {remaining} players remain.</p>
    {player && <Tally players={v.players} counts={vote.counts}/>}
  </div>;
}

function Ballot({v,busy,act}:Props) {
  const [choice, setChoice] = useState("");
  const active = v.players.filter(p=>!p.out);
  const watching = v.players.some(p=>p.id===v.me && p.out);
  const suspects = active.filter(p=>!v.runoff || v.runoff.includes(p.id));
  const name = (id?:string)=>v.players.find(p=>p.id===id)?.name;
  return <div className="center fade">
    <div className="timed-title">
      <h2>{v.runoff ? "Sudden death" : "Who’s the spy?"}</h2>
      <Countdown pausedMs={v.remainingMs??0}/>
    </div>
    <div className="ballot-strip">
      <span><b>{name(v.calledBy)}</b> called a vote</span>
      <span>Clock paused</span>
    </div>
    {v.runoff && <p role="status">
      <b>{new Intl.ListFormat("en-GB").format(suspects.map(p=>p.name))}</b> tied for the most votes. Everyone still playing must vote again, choosing only from those tied.
    </p>}
    {watching ? <>
      <Eye className="feature"/>
      <p>You’re spectating. Keep the location secret until the round ends.</p>
    </> : v.myVote ? <>
      <CheckCircle2 className="feature"/>
      <p>You voted for <b>{name(v.myVote)}</b>.</p>
      <p className="muted">Waiting for {active.filter(p=>!p.voted).map(p=>p.name).join(", ")}.</p>
    </> : <>
      {!v.runoff && <p className="muted">Choose one suspect. A tie means a sudden death vote.</p>}
      <div className="options">
        {suspects.filter(p=>p.id!==v.me).map(p=>
          <button key={p.id} className="option" disabled={busy} aria-pressed={choice===p.id}
            onClick={()=>setChoice(p.id)}>{p.name}{choice===p.id && <Check size={18}/>}</button>)}
      </div>
      <button className="btn gold" disabled={busy || !choice} onClick={()=>void act("cast",choice)}><Vote size={21}/>Lock in vote</button>
    </>}
    <p className="status" aria-live="polite">{v.voted} of {active.length} votes in</p>
  </div>;
}

function GuessReview({v,busy,act}:Props) {
  const review = v.review!;
  const [choice,setChoice] = useState<Decision>();
  const spy = v.players.find(p=>p.id===review.spy)!;
  const spectator = v.players.some(p=>p.id===v.me && p.out);
  return <div className="center fade">
    <div className="timed-title">
      <h2>Does it count?</h2>
      <Countdown pausedMs={v.remainingMs??0}/>
    </div>
    <p>{review.canJudge ? <><b>{spy.name}</b> is the spy.</> : "You’ve revealed your guess."} The clock is paused.</p>
    <dl className="guess-comparison">
      <div><dt><HatGlasses size={18}/>Spy’s guess</dt><dd><bdi>{review.guess}</bdi></dd></div>
      <div><dt><MapPin size={18}/>Actual location</dt><dd>{review.location}</dd></div>
    </dl>
    {!review.canJudge ?
      <p>Everyone else votes on your guess, including spectators. You need a majority to win.</p> :
      review.myDecision ? <p role="status" className="decision-saved">
        <CheckCircle2 size={20}/>You {review.myDecision==="accept" ? "accepted" : "rejected"} the guess.
      </p> : <>
        <p>{spectator && <b>Spectators vote too. </b>}Do both names mean the same place? Synonyms count if the majority agrees. A tie goes to the group.</p>
        <div className="pair decision" role="group" aria-label="Does the guess count?">
          <button className="option" disabled={busy} aria-pressed={choice==="accept"} onClick={()=>setChoice("accept")}><Check size={19}/>Accept</button>
          <button className="option" disabled={busy} aria-pressed={choice==="reject"} onClick={()=>setChoice("reject")}><X size={19}/>Reject</button>
        </div>
        <button className="btn gold" disabled={!choice||busy} onClick={()=>void act("judge",choice)}><Vote size={21}/>Lock in vote</button>
      </>}
    <p className="status" aria-live="polite">{review.submitted} of {review.eligible} votes in</p>
  </div>;
}

function Results({v,busy,act}:Props) {
  const r = v.result!;
  const name = (id:string)=>v.players.find(x=>x.id===id)?.name;
  return <div className="center fade">
    {r.winner==="spy" ? <HatGlasses className="feature"/> : <UsersRound className="feature"/>}
    <h2>{r.winner==="spy" ? "The spy wins!" : "The group wins!"}</h2>
    <p>{r.reason==="time" ? "Time’s up! The spy escaped detection." :
      r.reason==="finalTwo" ? <><b>{r.accused && name(r.accused)}</b> was innocent. The spy made it to the final two.</> :
      r.reason==="caught" ? <>The group caught <b>{name(r.spy)}</b> before time ran out.</> :
      <><b>{name(r.spy)}</b> guessed <b>“<bdi>{r.guess}</bdi>”</b>. {r.winner==="spy" ? "The group accepted the guess." :
        r.review && r.review.accepted===r.review.rejected ? "The vote was tied, so the guess didn’t pass." : "The group rejected the guess."}</>}</p>
    {r.review && <div className="decision-results">
      <span><Check size={17}/>{r.review.accepted} accepted</span>
      <span><X size={17}/>{r.review.rejected} rejected</span>
    </div>}
    <div className="reveal">
      <div><HatGlasses/>Spy <b>{name(r.spy)}</b></div>
      <div><MapPin/>Location <b>{r.location}</b></div>
    </div>
    {(r.reason==="caught" || r.reason==="finalTwo") && <Tally players={v.players} counts={r.counts}/>}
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
  // Keep the same deadline when a dialogue opens or an action is pending.
  const deadline = useMemo(()=>Date.now()+(v.remainingMs??0),[v]);
  function callVote() {
    if (v.mySpy) {
      open({kind:"guess",deadline,confirm:guess=>void act("guess",guess)});
    } else {
      open({kind:"confirm",title:"Call a vote?",deadline,
        details:"All cards will close. The clock pauses until everyone still playing has voted in private.",
        label:"Start vote",confirm:()=>void act("vote")});
    }
  }
  return <>
    {!lobby && <div className="round-header"><span>Round {v.round}</span><b>{me.name}</b></div>}
    {lobby ? <div className="fade">
      <Invite {...props}/>
      <Roster {...props}/>
      <RoundTime {...props}/>
      <div className="lobby-actions">
        <p className="status" aria-live="polite">{need>0 ? "Waiting for "+need+" more player"+(need===1?"":"s")+"…" :
          blocked ? "Away players need to reconnect or be removed." : host ? "Everyone here? Check the names before you start." : "Waiting for "+hostName+" to start the round."}</p>
        {host && <button className="btn gold" disabled={busy||need>0||blocked} onClick={()=>void act("start")}>Start round</button>}
      </div>
    </div> : v.phase==="deal" || v.phase==="talk" ? <div className="center">
      {v.phase==="deal" ? <>
        <h2>Your secret card</h2>
        <p className="muted">Your {v.minutes}-minute round starts when everyone has opened their card.</p>
      </> : <>
        <div className="timed-title">
          <h2>{me.out ? "Spectating" : "Question time"}</h2>
          <Countdown deadline={deadline}/>
        </div>
        {v.lastVote ? <LastVote v={v}/> :
          <p><b>{v.players.find(p=>p.id===v.first)?.name}</b> asks first. Answer out loud, then ask another player a question.</p>}
      </>}
      {me.out ? <>
        <Eye className="feature"/>
        <p>Keep the location secret. You can still vote on the spy’s guess. You’ll play again next round.</p>
      </> : <Secret {...props}/>}
      {v.phase==="deal" ? <>
        <p className="status" aria-live="polite">{v.seen} of {count} cards opened</p>
        <progress value={v.seen} max={count} aria-label="Cards opened"/>
        {me.seen && <p className="muted">Waiting for {v.players.filter(p=>!p.seen).map(p=>p.name).join(", ")}.</p>}
      </> : !me.out &&
        <button className="btn gold" disabled={busy} onClick={callVote}><Vote size={21}/>Call a vote</button>}
    </div> : v.phase==="vote" ?
      <Ballot key={v.ballot} {...props}/> : v.phase==="review" ? <GuessReview {...props}/> : <Results {...props}/>}
    <div className="room-foot">
      {lobby ? <button className="quiet" disabled={busy} onClick={()=>open({kind:"confirm", title:"Leave room?",
        details:host && count>1 ? "Another player will take over as host." : count===1 ? "You’re the last player. This will close the room." : "You can rejoin while the lobby is open.",
        label:"Leave",confirm:()=>void act("leave")})}><LogOut size={16}/>Leave room</button> :
        <small>Room {v.code}</small>}
      {host && !lobby && v.phase!=="result" && <button className="quiet" disabled={busy} onClick={()=>open({kind:"confirm",title:"End this round?",
        details:v.phase==="review" ? "Discard the guess and all votes, then return everyone to the lobby." : "Discard this round and return everyone to the lobby. No roles will be revealed.",
        label:"End round",confirm:()=>void act("reset")})}>End round</button>}
      {v.canClaim && <button className="quiet" disabled={busy} onClick={()=>void act("claim")}>Take over as host</button>}
    </div>
  </>;
}
