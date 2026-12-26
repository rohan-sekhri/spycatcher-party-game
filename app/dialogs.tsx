import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

export type Dialog =
  | {kind:"help"}
  | {kind:"share"; url:string; code:string}
  | {kind:"confirm"; title:string; details:string; label:string; confirm:()=>void};

export function Overlay({dialog, close}:{dialog:Dialog; close:()=>void}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const current = ref.current!;
    current.showModal();
    return () => current.close();
  }, []);
  return <dialog className="modal" aria-labelledby="dialog-title" ref={ref} onCancel={close}
      onClick={e => {if(e.target === ref.current) close()}}>
    <div className="modal-body">
      <button type="button" aria-label="Close" className="icon close" onClick={close}><X/></button>
      {dialog.kind === "help" ?
        <>
          <h2 id="dialog-title">How to play</h2>
          <p>Play together in person or on a voice call. Each player needs their own phone or browser.</p>
          <ol className="steps">
            <li><b>Get everyone in.</b> Share the room link, QR code or six letters. The host plays too and starts when all 3–20 names are in.</li>
            <li><b>Peek in private.</b> One random player is the spy. Everyone else gets the same location. Hide your card once you’ve seen it.</li>
            <li><b>Trade clues out loud.</b> Ask someone a question like “What would you wear here?” They answer, then ask someone else. Keep the place a secret.</li>
            <li><b>Pick a suspect.</b> The host opens voting. Everyone votes once. If the top vote is tied or an innocent player gets the most votes, the spy wins.</li>
            <li><b>Give the spy one shot.</b> A caught spy can still win by guessing the location. A wrong guess gives the group the win.</li>
          </ol>
          <button className="btn gold" onClick={close}>Got it</button>
        </> : dialog.kind === "share" ?
        <div className="center">
          <h2 id="dialog-title">Scan to join</h2>
          <div className="qr"><QRCodeSVG value={dialog.url} size={236} fgColor="#061427" level="M" /></div>
          <div className="code">{dialog.code}</div>
          <p>Or open this link on each phone.</p>
          <input readOnly value={dialog.url} onFocus={e=>e.currentTarget.select()} aria-label="Room invite link"/>
        </div> :
        <>
          <h2 id="dialog-title">{dialog.title}</h2>
          <p>{dialog.details}</p>
          <div className="pair"><button className="btn line" onClick={close}>Cancel</button>
          <button className="btn gold" onClick={()=>{close(); dialog.confirm()}}>{dialog.label}</button></div>
        </>
      }
    </div>
  </dialog>;
}
