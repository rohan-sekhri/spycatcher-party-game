import { useEffect, useRef, useState } from "react";
import { Clock3, Pause, X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

export type Dialog =
  | {kind:"help"}
  | {kind:"share"; url:string; code:string}
  | {kind:"guess"; deadline:number; confirm:(guess:string)=>void}
  | {kind:"confirm"; title:string; details:string; label:string; deadline?:number; confirm:()=>void};

// The server decides the outcome. Each phone only redraws the countdown.
export function Countdown(props:{deadline:number}|{pausedMs:number}) {
  const deadline = "deadline" in props ? props.deadline : undefined;
  const [time,setTime] = useState(()=>deadline ? Math.max(0,Math.ceil((deadline-Date.now())/1000)) : 0);
  useEffect(()=>{
    if (deadline===undefined) return;
    const end = deadline;
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      const remaining = Math.max(0,end-Date.now());
      setTime(Math.ceil(remaining/1000));
      if (remaining) timer = setTimeout(tick,remaining%1000 || 1000);
    }
    tick();
    return ()=>clearTimeout(timer);
  },[deadline]);
  const paused = "pausedMs" in props;
  const seconds = paused ? Math.ceil(props.pausedMs/1000) : time;
  return <span role="timer" aria-label={paused?"Round paused":"Round time remaining"} className={"timer"+(!paused && seconds<=10?" urgent":"")}>
    {paused ? <Pause size={16} fill="currentColor"/> : <Clock3 size={18}/>}{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,"0")}
  </span>;
}

function GuessPrompt({dialog, close}:{dialog:Extract<Dialog,{kind:"guess"}>; close:()=>void}) {
  const [text,setText] = useState("");
  const guess = text.trim();
  const valid = /[\p{L}\p{N}]/u.test(guess) && !/[\p{Cc}\p{Cf}]/u.test(guess);
  useEffect(()=>{
    // A draft stays on this screen and disappears if the player switches apps.
    window.addEventListener("blur",close);
    window.addEventListener("pagehide",close);
    document.addEventListener("visibilitychange",close);
    return ()=>{
      window.removeEventListener("blur",close);
      window.removeEventListener("pagehide",close);
      document.removeEventListener("visibilitychange",close);
    };
  },[close]);
  return <>
    <h2 id="dialog-title">Name the location</h2>
    <Countdown deadline={dialog.deadline}/>
    <p>You get <b>one guess</b>. Revealing it identifies you as the spy and pauses the clock. Everyone else votes on whether it counts. You need a majority to win.</p>
    <label>Your guess
      <input aria-describedby="guess-hint" autoComplete="off" spellCheck={false} maxLength={80} value={text}
        onChange={e=>setText(e.target.value)} placeholder="Type your guess"/>
    </label>
    <small id="guess-hint">Different wording is fine if the group agrees.</small>
    <div className="pair">
      <button className="btn line" onClick={close}>Cancel</button>
      <button className="btn gold" disabled={!valid} onClick={()=>{close();dialog.confirm(guess)}}>Reveal guess</button>
    </div>
  </>;
}

export function Overlay({dialog, close}:{dialog:Dialog; close:()=>void}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const current = ref.current!;
    current.showModal();
    if (dialog.kind==="guess") current.querySelector("input")?.focus();
    return () => current.close();
  }, [dialog.kind]);
  return <dialog className="modal" aria-labelledby="dialog-title" ref={ref} onCancel={close}
      onClick={e => {if(e.target === ref.current) close()}}>
    <div className="modal-body">
      <button type="button" aria-label="Close" className="icon close" onClick={close}><X/></button>
      {dialog.kind === "help" ?
        <>
          <h2 id="dialog-title">How to play</h2>
          <p>Play together in person or on a voice call. Each player needs their own phone or browser.</p>
          <ol className="steps">
            <li><b>Get everyone in.</b> Share the room link, QR code or six letters. The host sets the round time and starts when all 3–20 players are in.</li>
            <li><b>Peek in private.</b> One random player is the spy. Everyone else gets the same location. The countdown starts once everyone has opened their card.</li>
            <li><b>Trade clues out loud.</b> Ask someone “What would you wear here?” They answer, then ask someone else. Keep the place a secret.</li>
            <li><b>Call a vote.</b> Any active player with a location card can start a ballot during questions. The clock pauses until everyone still playing, including the spy, votes privately. You can’t vote for yourself.</li>
            <li><b>Break a tie.</b> Whoever gets the most votes is out. A tie triggers sudden death. Everyone still playing votes again, choosing only from the tied players. Repeat until the tie breaks.</li>
            <li><b>Catch the spy.</b> Vote out the spy and the group wins. An innocent player who’s out watches in silence while the countdown resumes. If just two players remain, the spy wins immediately.</li>
            <li><b>Playing as the spy?</b> Win by lasting until time runs out, or tap <b>Call a vote</b> to type the location. Revealing your guess identifies you as the spy and pauses the clock.</li>
            <li><b>Judge the guess.</b> Everyone except the spy votes privately, including spectators. Compare the guess with the location. “Movie theatre” can count for “Cinema”. The spy needs more than half the votes. A tie goes to the group.</li>
          </ol>
          <button className="btn gold" onClick={close}>Got it</button>
        </> : dialog.kind === "share" ?
        <div className="center">
          <h2 id="dialog-title">Scan to join</h2>
          <div className="qr"><QRCodeSVG value={dialog.url} size={236} fgColor="#061427" level="M" /></div>
          <div className="code">{dialog.code}</div>
          <p>Or open this link on each phone.</p>
          <input readOnly value={dialog.url} onFocus={e=>e.currentTarget.select()} aria-label="Room invite link"/>
        </div> : dialog.kind === "guess" ? <GuessPrompt dialog={dialog} close={close}/> :
        <>
          <h2 id="dialog-title">{dialog.title}</h2>
          {dialog.deadline!==undefined && <Countdown deadline={dialog.deadline}/>}
          <p>{dialog.details}</p>
          <div className="pair"><button className="btn line" onClick={close}>Cancel</button>
          <button className="btn gold" onClick={()=>{close(); dialog.confirm()}}>{dialog.label}</button></div>
        </>
      }
    </div>
  </dialog>;
}
