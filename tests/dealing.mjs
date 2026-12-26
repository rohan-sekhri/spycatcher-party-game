// Node 24. Exercise the real game state machine with an explicit server clock.
import assert from "node:assert/strict";
import {advance, createRoom, GameError, move, validate, view} from "../lib/game.ts";

function table(count, protocol = 3) {
  const people = Array.from({length: count}, (_, i) => ({protocol, name: "Agent " + i, token: crypto.randomUUID()}));
  const room = createRoom({action: "create", ...people[0]}, 0);
  let revision = 1, now = 0;
  function send(index, action, target, time = now, extra = {}) {
    assert(time >= now, "Test clock must advance monotonically");
    now = time;
    const cmd = {action, target, ...people[index], round: room.round, revision,
      ballot: room.deal?.ballot ?? 0, ...extra};
    if (advance(room, now)) revision++;
    if (move(room, revision, cmd, now)) revision++;
    if (room.phase !== "lobby") validate(room);
    return view(room, "ABCDEF", revision, cmd, now);
  }
  for (let i = 1; i < count; i++) send(i, "join");
  const id = i => room.players[i].id;
  return {room, send, people, id};
}

// Choose roles by inspecting the deal so the tests work whichever player is the spy.
function discussion(count = 5, minutes = 8, started = 1000, protocol = 3) {
  const game = table(count, protocol);
  const {room, send, id, people} = game;
  send(0, "duration", String(minutes));
  send(0, "start");
  const all = people.map((_, i) => i);
  const spy = all.find(i => id(i) === room.deal.spy);
  const regulars = all.filter(i => i !== spy);
  const caller = regulars.find(i => i !== 0);
  for (const i of all) {
    const card = send(i, "peek").card;
    assert.equal(card.spy, i === spy);
    send(i, "seen", undefined, i === count - 1 ? started : 0);
  }
  assert.equal(room.phase, "talk");
  return {...game, spy, regulars, caller, all, started};
}

let cardsChecked = 0;
for (let n = 3; n <= 20; n++) {
  const {room, send, people} = table(n);
  const recent = [];
  for (let trial = 0; trial < 500; trial++) {
    send(0, "start");
    const cards = people.map((_, i) => send(i, "peek").card);
    assert.equal(cards.filter(c => c.spy).length, 1);
    assert.equal(cards.filter(c => !c.spy && c.location === room.deal.location).length, n - 1);
    assert.equal("location" in cards.find(c => c.spy), false);
    assert(!recent.includes(room.deal.location));
    recent.unshift(room.deal.location);
    recent.splice(12);
    cardsChecked += n;
    send(0, "reset");
  }
}
console.log("PASS 9,000 rounds and " + cardsChecked + " cards across every group size from 3 to 20.");

{
  const {room, send} = table(3);
  assert.equal(send(0, "state").minutes, 8);
  assert.throws(() => send(1, "duration", "5"), GameError);
  for (const bad of ["", "0", "31", "-1", "2.5", "ten", undefined])
    assert.throws(() => send(0, "duration", bad), GameError);
  send(0, "duration", "30");
  assert.equal(send(1, "state").minutes, 30);
  send(0, "duration", "1");
  send(0, "start");
  assert.throws(() => send(0, "duration", "2"), GameError);
  for (const corrupt of [
    r => r.deal.spy = "missing", r => r.deal.location = "", r => r.players.pop(),
    r => r.players[1].id = r.players[0].id, r => r.players[1].token = r.players[0].token,
    r => r.deal.out = [r.deal.spy], r => r.deal.out = ["missing"]
  ]) {
    const bad = structuredClone(room);
    corrupt(bad);
    assert.throws(() => validate(bad));
  }
  assert.throws(() => send(0, "vote"), GameError);
  assert.throws(() => send(0, "guess", room.deal.location), GameError);
}
{
  const {send, room} = table(3);
  assert.throws(() => send(1, "claim", null, 25000), GameError);
  assert.throws(() => send(0, "start", null, 65000), GameError);
  const claimed = send(1, "claim", null, 160000);
  assert.equal(room.host, claimed.me);
  send(0, "state", null, 160000);
  send(2, "state", null, 160000);
  assert.equal(send(1, "start", null, 160000).phase, "deal");
}
console.log("PASS deal validation, host-only duration, presence and host recovery.");

{
  const {send, spy, room, id, all, caller, regulars, started} = discussion(4, 1);
  for (const i of all) {
    const state = send(i, "state");
    assert.equal(state.mySpy, i === spy);
    assert.equal(state.card, undefined);
    assert.equal(state.result, undefined);
    assert.equal(state.review, undefined);
    assert.equal(state.locations, undefined);
    assert(!JSON.stringify(state).includes(room.deal.location));
    assert(!state.players.some(p => "spy" in p || "token" in p));
  }
  assert.throws(() => send(caller, "guess", room.deal.location), GameError);
  assert.throws(() => send(spy, "vote"), GameError);
  for (const guess of [undefined, "", "   ", "...", "x".repeat(81)])
    assert.throws(() => send(spy, "guess", guess), GameError);
  assert.throws(() => send(caller, "judge", "accept"), GameError);
  assert.equal(send(caller, "state").phase, "talk");
  // Even with a single millisecond left, submitting a guess pauses the clock.
  room.deal.location = "Cinema";
  const guess = "Movie theatre";
  const opened = send(spy, "guess", guess, started + 59999);
  assert.equal(opened.phase, "review");
  assert.equal(opened.ballot, 1);
  assert.equal(opened.remainingMs, 1);
  for (const i of all) {
    const state = send(i, "state", undefined, started + 180000);
    assert.equal(state.phase, "review");
    assert.equal(state.remainingMs, 1);
    assert.equal(state.result, undefined);
    assert.equal(state.review.spy, id(spy));
    assert.equal(state.review.location, "Cinema");
    assert.equal(state.review.guess, guess);
    assert.equal(state.review.canJudge, i !== spy);
    assert.equal(state.review.eligible, 3);
    assert.equal(state.review.submitted, 0);
  }
  assert.throws(() => send(spy, "guess", "Cinema"), GameError);
  assert.throws(() => send(spy, "judge", "accept"), GameError);
  assert.throws(() => send(caller, "vote"), GameError);
  assert.throws(() => send(caller, "cast", id(spy)), GameError);
  const [first, second, third] = regulars;
  for (const target of [undefined, "", "maybe", "accept ", true])
    assert.throws(() => send(first, "judge", target), GameError);
  assert.throws(() => send(first, "judge", "accept", undefined, {ballot: 0}), GameError);
  const mine = send(first, "judge", "accept");
  assert.equal(mine.review.submitted, 1);
  assert.equal(mine.review.myDecision, "accept");
  assert.throws(() => send(first, "judge", "reject"), GameError);
  for (const i of [second, third, spy]) {
    const state = send(i, "state");
    assert.equal(state.review.submitted, 1);
    assert.equal(state.review.myDecision, undefined);
    assert(!JSON.stringify(state).includes('"accept"'));
    assert.equal(state.review.accepted, undefined);
    assert.equal(state.review.rejected, undefined);
  }
  assert.equal(send(first, "state").review.myDecision, "accept");
  // A majority cannot end the vote early. Every non-spy has a say.
  assert.equal(send(second, "judge", "accept").phase, "review");
  assert.equal(send(third, "judge", "reject").phase, "result");
  for (const i of all) {
    const {result} = send(i, "state");
    assert.equal(result.winner, "spy");
    assert.equal(result.reason, "guess");
    assert.equal(result.spy, id(spy));
    assert.equal(result.location, "Cinema");
    assert.equal(result.guess, guess);
    assert.deepEqual(result.review, {accepted: 2, rejected: 1});
  }
  assert.throws(() => send(first, "judge", "reject"), GameError);
  assert.throws(() => send(spy, "guess", "Cinema"), GameError);
  const reset = send(0, "reset");
  assert.equal(reset.review, undefined);
  assert.equal(reset.result, undefined);
  // A delayed vote must fail even if a later round reuses the same ballot number.
  send(0, "start");
  for (const i of all) {
    send(i, "peek");
    send(i, "seen");
  }
  const newSpy = all.find(i => id(i) === room.deal.spy);
  const judge = regulars.find(i => i !== newSpy);
  const next = send(newSpy, "guess", "Library");
  assert.equal(next.ballot, opened.ballot);
  assert.throws(() => send(judge, "judge", "reject", undefined, {round: opened.round}), GameError);
  assert.equal(send(judge, "state").review.submitted, 0);
}
{
  // A literal match must still go through the group's decision.
  const {send, spy, room, regulars} = discussion(4);
  const exact = room.deal.location;
  assert.equal(send(spy, "guess", exact).phase, "review");
  send(regulars[0], "judge", "reject");
  send(regulars[1], "judge", "accept");
  const {result} = send(regulars[2], "judge", "reject");
  assert.equal(result.guess, exact);
  assert.equal(result.winner, "group");
  assert.deepEqual(result.review, {accepted: 1, rejected: 2});
}
{
  // Spectators cannot accuse, but their judgement still counts for a location guess.
  const {send, spy, regulars, all, id, caller, room} = discussion(5);
  const [spectator, third, fourth] = regulars.filter(i => i !== caller);
  const first = send(caller, "vote");
  for (const i of all) send(i, "cast", id(i === spectator ? spy : spectator));
  assert(send(spectator, "state").players.find(p => p.id === id(spectator)).out);
  assert.throws(() => send(spectator, "vote"), GameError);
  const submitted = send(spy, "guess", room.deal.location);
  assert.equal(submitted.ballot, first.ballot + 1);
  assert.equal(submitted.review.eligible, 4);
  assert.equal(send(spectator, "state").review.canJudge, true);
  assert.throws(() => send(spectator, "judge", "accept", undefined, {ballot: first.ballot}), GameError);
  send(caller, "judge", "accept");
  send(third, "judge", "reject");
  assert.equal(send(fourth, "judge", "accept").phase, "review");
  const tied = send(spectator, "judge", "reject");
  assert.equal(tied.phase, "result");
  assert.equal(tied.result.winner, "group");
  assert.equal(tied.result.reason, "guess");
  assert.deepEqual(tied.result.review, {accepted: 2, rejected: 2});
  assert.throws(() => send(spectator, "judge", "accept"), GameError);
}
console.log("PASS paused review, private decisions, synonyms, exact matches, spectator judgement and ties.");

// Previously deployed clients keep their scoring rules in older rooms.
{
  const {send, spy, room, id, all} = discussion(5, 8, 1000, 2);
  // Use a known punctuation-heavy location to test typing on different keyboards.
  room.deal.location = "Dentist’s office";
  const guessed = send(spy, "guess", "  DENTIST's   OFFICE! ");
  assert.equal(guessed.phase, "result");
  for (const i of all) {
    const {result} = send(i, "state");
    assert.equal(result.winner, "spy");
    assert.equal(result.reason, "guess");
    assert.equal(result.spy, id(spy));
    assert.equal(result.location, room.deal.location);
    assert(result.guess);
  }
  assert.throws(() => send(spy, "guess", "somewhere else"), GameError);
}
{
  const {send, spy, id} = discussion(5, 8, 1000, 2);
  const {result} = send(spy, "guess", "Somewhere else");
  assert.equal(result.reason, "guess");
  assert.equal(result.winner, "group");
  assert.equal(result.guess, "Somewhere else");
  assert.equal(result.spy, id(spy));
  assert.throws(() => send(spy, "guess", result.location), GameError);
}
console.log("PASS automatic scoring in legacy protocol 2 rooms.");

{
  const {send, id, all, spy, caller, regulars, room, started} = discussion(5, 5);
  const initial = send(caller, "state");
  const firstVote = send(caller, "vote", undefined, started + 17000);
  assert.equal(firstVote.calledBy, id(caller));
  assert.equal(firstVote.remainingMs, 283000);
  assert.throws(() => send(spy, "guess", room.deal.location), GameError);
  assert.throws(() => send(caller, "cast", id(caller)), GameError);
  const [innocent, third, fourth] = regulars.filter(i => i !== caller);
  // Two votes each for caller and innocent, one vote for the spy.
  for (const [i, target] of [[caller, innocent], [innocent, caller], [spy, innocent],
    [third, caller], [fourth, spy]]) send(i, "cast", id(target));
  const tie = send(caller, "state", undefined, started + 340000);
  assert.equal(tie.phase, "vote");
  assert.equal(tie.remainingMs, firstVote.remainingMs);
  assert.deepEqual(new Set(tie.runoff), new Set([id(caller), id(innocent)]));
  assert.equal(tie.ballot, firstVote.ballot + 1);
  assert(!tie.players.some(p => p.out));
  assert.equal(tie.voted, 0);
  assert(!tie.players.some(p => p.voted));
  assert.equal(tie.myVote, undefined);
  assert.throws(() => send(caller, "cast", id(innocent), undefined, {ballot: firstVote.ballot}), GameError);
  assert.throws(() => send(caller, "cast", id(caller)), GameError);
  assert.throws(() => send(caller, "cast", id(spy)), GameError);
  const mine = send(caller, "cast", id(innocent));
  assert.equal(mine.myVote, id(innocent));
  assert.equal(send(spy, "state").myVote, undefined);
  assert.throws(() => send(caller, "cast", id(innocent)), GameError);
  for (const i of all.filter(i => i !== caller)) send(i, "cast", id(i === innocent ? caller : innocent));
  const watching = send(innocent, "state");
  assert.equal(watching.phase, "talk");
  assert.equal(watching.remainingMs, firstVote.remainingMs);
  assert.equal(send(caller, "state", undefined, started + 345000).remainingMs, 278000);
  assert.throws(() => send(caller, "vote", undefined, undefined, {ballot: initial.ballot}), GameError);
  assert.throws(() => send(spy, "guess", "Zoo", undefined, {ballot: initial.ballot}), GameError);
  assert.equal(watching.lastVote.accused, id(innocent));
  assert.equal(watching.lastVote.counts[id(innocent)], 4);
  assert.deepEqual(watching.players.filter(p => p.out).map(p => p.id), [id(innocent)]);
  assert.throws(() => send(innocent, "vote"), GameError);
  assert.throws(() => send(innocent, "peek"), GameError);
  assert.throws(() => send(innocent, "guess", room.deal.location), GameError);

  const next = send(caller, "vote");
  assert.equal(next.remainingMs, 278000);
  assert.equal(next.runoff?.length ?? 0, 0);
  assert.throws(() => send(innocent, "cast", id(spy)), GameError);
  assert.throws(() => send(caller, "cast", id(innocent)), GameError);
  for (const i of all.filter(i => i !== innocent)) send(i, "cast", id(i === spy ? caller : spy));
  const ended = send(innocent, "state");
  assert.equal(ended.phase, "result");
  assert.equal(ended.result.winner, "group");
  assert.equal(ended.result.reason, "caught");
  assert.equal(ended.result.accused, id(spy));
  assert.throws(() => send(spy, "guess", room.deal.location), GameError);
  const lobby = send(0, "reset");
  assert(!lobby.players.some(p => p.out));
  assert.equal(lobby.minutes, 5);
  send(0, "start");
  assert(send(innocent, "peek").card);
}
{
  const {send, id, caller, started} = discussion(4, 1);
  const first = send(caller, "vote");
  for (const [i, target] of [1, 0, 0, 1].entries()) send(i, "cast", id(target));
  const second = send(caller, "state");
  assert.equal(second.ballot, first.ballot + 1);
  send(2, "cast", id(0));
  const stillVoting = send(caller, "state", undefined, started + 31000);
  assert.equal(stillVoting.phase, "vote");
  assert.equal(stillVoting.voted, 1);
  assert.equal(stillVoting.ballot, second.ballot);
  send(0, "cast", id(1));
  send(1, "cast", id(0));
  send(3, "cast", id(1));
  const third = send(caller, "state");
  assert.equal(third.ballot, second.ballot + 1);
  assert.deepEqual(new Set(third.runoff), new Set([id(0), id(1)]));
  assert.equal(third.voted, 0);
  const paused = send(caller, "state", undefined, started + 90000);
  assert.equal(paused.phase, "vote");
  assert.equal(paused.remainingMs, 60000);
  assert.equal(paused.ballot, third.ballot);
}
{
  const {send, id, caller, regulars, spy} = discussion(3);
  const innocent = regulars.find(i => i !== caller);
  send(caller, "vote");
  send(caller, "cast", id(innocent));
  send(innocent, "cast", id(spy));
  const last = send(spy, "cast", id(innocent));
  assert.equal(last.phase, "result");
  assert.equal(last.result.winner, "spy");
  assert.equal(last.result.reason, "finalTwo");
  assert.equal(last.result.accused, id(innocent));
  assert.equal(last.result.spy, id(spy));
  assert.throws(() => send(caller, "vote"), GameError);
}
console.log("PASS non-host votes, repeated runoffs, private and stale ballots, spectators, final two, capture and replay.");

{
  // Waiting on the last card consumes none of the selected time.
  const {send, spy, caller, started, room} = discussion(3, 1, 90000);
  assert.equal(send(spy, "state").remainingMs, 60000);
  assert.equal(send(caller, "state", undefined, started + 59999).remainingMs, 1);
  assert.throws(() => send(spy, "guess", "wrong", started + 60000), GameError);
  const {result} = send(caller, "state");
  assert.equal(result.reason, "time");
  assert.equal(result.winner, "spy");
  assert.equal(result.location, room.deal.location);
  assert.throws(() => send(caller, "vote"), GameError);
}
{
  const {send, spy, id, caller, started, regulars} = discussion(5, 1);
  send(caller, "vote", undefined, started + 59999);
  send(caller, "cast", id(spy));
  const waiting = send(spy, "state", undefined, started + 120000);
  assert.equal(waiting.phase, "vote");
  assert.equal(waiting.remainingMs, 1);
  for (const i of regulars.filter(i => i !== caller)) send(i, "cast", id(spy));
  assert.equal(send(spy, "state").phase, "vote");
  const caught = send(spy, "cast", id(caller));
  assert.equal(caught.result.reason, "caught");
  assert.equal(caught.result.winner, "group");
}
{
  const {send, spy, caller, started} = discussion(5, 1);
  assert.throws(() => send(caller, "vote", undefined, started + 60000), GameError);
  const {result} = send(spy, "state");
  assert.equal(result.reason, "time");
  assert.equal(result.winner, "spy");
}
console.log("PASS server countdown, paused ballots, missing voters and late actions.");
