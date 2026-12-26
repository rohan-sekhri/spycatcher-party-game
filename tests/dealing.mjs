// Node 24. Exercises the actual server's deal validation and per-player projection.
import assert from "node:assert/strict";
import {createRoom, move, validate, view, places} from "../lib/game.ts";

function table(count) {
  const people = Array.from({length: count}, (_,i)=>({name:"Agent "+i,token:crypto.randomUUID()}));
  const room = createRoom(people[0], 0);
  let revision = 1;
  function send(index, action, target, now=0) {
    const cmd = {action, target, ...people[index], round:room.round,revision};
    if (move(room, revision, cmd, now)) revision++;
    return view(room, "ABCDEF", revision, cmd, now);
  }
  for (let i=1;i<count;i++) send(i,"join");
  return {room,send,people};
}
let cardsChecked=0;
for (let n=3;n<=20;n++) {
  const {room,send,people}=table(n);
  const recent=[];
  for (let trial=0;trial<500;trial++){
    send(0,"start");
    validate(room);
    const cards=people.map((_,i)=>send(i,"peek").card);
    assert.equal(cards.filter(c=>c.spy).length,1);
    assert.equal(cards.filter(c=>!c.spy && c.location===room.deal.location).length,n-1);
    assert.equal("location" in cards.find(c=>c.spy),false);
    assert(!recent.includes(room.deal.location));
    recent.unshift(room.deal.location);
    recent.splice(12);
    cardsChecked+=n;
    send(0,"reset");
  }
}
console.log("PASS 9,000 rounds and "+cardsChecked+" cards across every group size from 3 to 20.");
{
  const {room,send}=table(3);
  send(0,"start");
  for (const corrupt of [
    r=>r.deal.spy="missing",r=>r.deal.location="",r=>r.players.pop(),
    r=>r.players[1].id=r.players[0].id,r=>r.players[1].token=r.players[0].token
  ]){
    const bad=structuredClone(room);
    corrupt(bad);
    assert.throws(()=>validate(bad));
  }
  for(let i=0;i<3;i++){send(i,"peek");send(i,"seen")}
  send(0,"vote");
  for(let i=0;i<3;i++)send(i,"cast",room.players[(i+1)%3].id);
  const tie=send(0,"state").result;
  assert.equal(tie.accused,null);
  assert.equal(tie.winner,"spy");
  send(0,"reset");
  send(0,"start");
  for(let i=0;i<3;i++){send(i,"peek");send(i,"seen")}
  send(0,"vote");
  const spyIndex = room.players.findIndex(p=>p.id===room.deal.spy);
  for(let i=0;i<3;i++)send(i,"cast",i===spyIndex ? room.players[(i+1)%3].id : room.deal.spy);
  assert.equal(send(spyIndex,"guess",places.find(s=>s!==room.deal.location)).result.winner,"group");
}
{
  const {send,room}=table(3);
  assert.throws(()=>send(1,"claim",null,25000));
  assert.throws(()=>send(0,"start",null,65000));
  const claimed=send(1,"claim",null,160000);
  assert.equal(room.host,claimed.me);
  send(0,"state",null,160000);
  send(2,"state",null,160000);
  assert.equal(send(1,"start",null,160000).phase,"deal");
}
console.log("PASS rejected invalid deals, tie, wrong guess, offline player, and host recovery.");
