import type { Card, Command, Decision, Phase, Result, Tally, View } from "./types";

export const places = [
  "Airport", "Aquarium", "Art gallery", "Bakery", "Bank", "Barber shop", "Beach", "Bookshop",
  "Bowling alley", "Bus stop", "Campsite", "Castle", "Casino", "Cemetery", "Cinema", "Circus",
  "Coffee shop", "Comedy club", "Concert hall", "Courthouse", "Cruise ship", "Dentist’s office",
  "Desert island", "Farm", "Fire station", "Fishing boat", "Football stadium", "Forest",
  "Funfair", "Gym", "Hospital", "Hotel", "Ice rink", "Jungle", "Laundromat", "Library", "Lighthouse",
  "Mountaintop", "Museum", "Nightclub", "Office", "Park", "Pet shop", "Pirate ship",
  "Playground", "Police station", "Prison", "Recording studio", "Restaurant", "School",
  "Shopping mall", "Ski resort", "Space station", "Spa", "Submarine", "Supermarket",
  "Swimming pool", "Theatre", "Train station", "Water park", "Wedding", "Zoo",
].sort();
const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
export const expiry = 12 * 60 * 60 * 1000;

export class GameError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function requireGame(ok: unknown, message: string, status = 409): asserts ok {
  if (!ok) throw new GameError(message, status);
}

function pick<T>(items: T[]): T {
  const limit = 2 ** 32 - (2 ** 32 % items.length);
  const buffer = new Uint32Array(1);
  do { crypto.getRandomValues(buffer); } while (buffer[0] >= limit);
  return items[buffer[0] % items.length];
}
export function roomCode() {
  return Array.from({length: 6}, () => pick([...letters])).join("");
}
type Player = {id: string; token: string; name: string; active: number};
type Deal = {
  spy: string; location: string; first: string;
  seen: string[]; ballots: Record<string,string>;
  started?: number; result?: Result;
  ballot: number; out: string[]; deadline?: number; paused?: number;
  calledBy?: string; runoff?: string[]; lastVote?: Tally;
  review?: {guess: string; decisions: Record<string, Decision>};
};
export type Room = {
  groupReview?: boolean; minutes?: number; round: number; phase: Phase; players: Player[]; host: string; rosterVersion: number;
  recent: string[]; deal?: Deal;
};
function player(cmd: Command, now: number): Player {
  const name = typeof cmd.name === "string" ? cmd.name.normalize("NFKC").trim().replace(/\s+/g, " ") : "";
  requireGame(name.length && [...name].length <= 20 && !/[\p{Cc}\p{Cf}]/u.test(name) && /[\p{L}\p{N}\p{S}]/u.test(name),
    "Enter a name of 1–20 characters.", 400);
  return {id: crypto.randomUUID(), token: cmd.token, name, active: now};
}
export function createRoom(cmd: Command, now: number): Room {
  const leader = player(cmd, now);
  return {groupReview: cmd.protocol === 3, minutes: 8, round: 0, phase: "lobby", players: [leader], host: leader.id, rosterVersion: 1, recent: []};
}
function role(deal: Deal, id: string): Card {
  return deal.spy === id ? {spy: true} : {spy: false, location: deal.location};
}

// No independent role draws or location draws per device. Only this deal is persisted.
export function validate(room: Room) {
  const ids = room.players.map(p => p.id);
  const d = room.deal;
  if (!d || room.phase === "lobby" || ids.length < 3 || ids.length > 20 ||
      new Set(ids).size !== ids.length || !ids.includes(room.host) || !ids.includes(d.first) ||
      new Set(room.players.map(p => p.token)).size !== ids.length || !places.includes(d.location))
    throw new Error("Invalid round");
  if (room.minutes && (d.out.includes(d.spy) || new Set(d.out).size !== d.out.length ||
      d.out.some(id => !ids.includes(id)) || (room.phase === "talk" && !Number.isFinite(d.deadline)) ||
      (room.phase === "vote" && (!d.paused || d.deadline !== undefined)))) throw new Error("Invalid round state");
  if (room.phase === "review") {
    if (!room.groupReview || !d.paused || d.deadline !== undefined || !d.review?.guess ||
        Object.entries(d.review.decisions).some(([id, choice]) =>
          id === d.spy || !ids.includes(id) || (choice !== "accept" && choice !== "reject")))
      throw new Error("Invalid guess review");
  }
  const cards = ids.map(id => role(d, id));
  if (cards.filter(c => c.spy).length !== 1 ||
      cards.filter(c => !c.spy && c.location === d.location).length !== ids.length - 1)
    throw new Error("Invalid assignments");
}
function tally(d: Deal) {
  const counts: Record<string, number> = {};
  for (const target of Object.values(d.ballots)) counts[target] = (counts[target] || 0) + 1;
  const high = Math.max(...Object.values(counts));
  const tied = Object.keys(counts).filter(id => counts[id] === high);
  return {counts, tied, accused: tied.length === 1 ? tied[0] : null};
}
// Only older clients still score by spelling. New guesses need at least one letter or number.
function spelling(input: string) {
  return input.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
}
function finish(room: Room, reason: Result["reason"], guess?: string) {
  const d = room.deal!;
  const {counts, accused} = tally(d);
  let win = reason === "time" || reason === "finalTwo";
  let review: Result["review"];
  if (reason === "guess") {
    if (room.groupReview) {
      const votes = Object.values(d.review!.decisions);
      if (votes.length !== room.players.length - 1) throw new Error("Incomplete guess review");
      const accepted = votes.filter(choice => choice === "accept").length;
      review = {accepted, rejected: votes.length - accepted};
      win = accepted > review.rejected;
      guess = d.review!.guess;
      delete d.review;
    } else {
      win = spelling(guess!) === spelling(d.location);
    }
  }
  d.result = {counts, accused, spy: d.spy, location: d.location, guess, review, reason, winner: win ? "spy" : "group"};
  room.phase = "result";
}

// Apply a deadline before any user command, even if every device was asleep.
export function advance(room: Room, now: number) {
  if (room.phase !== "talk" || !room.minutes || now < room.deal!.deadline!) return false;
  finish(room, "time");
  return true;
}

function resolveBallot(room: Room, now: number) {
  const d = room.deal!;
  const {accused, counts, tied} = tally(d);
  if (!accused) {
    d.runoff = tied;
    d.ballots = {};
    d.ballot++;
  } else if (accused === d.spy) {
    finish(room, "caught");
  } else {
    d.out.push(accused);
    if (room.players.length - d.out.length === 2) {
      finish(room, "finalTwo");
      return;
    }
    d.lastVote = {counts, accused};
    d.ballots = {};
    delete d.runoff;
    delete d.calledBy;
    d.deadline = now + d.paused!;
    delete d.paused;
    room.phase = "talk";
  }
}

const away = (p: Player, now: number) => now - p.active > 60_000;
const canClaim = (room: Room, now: number) => now - room.players.find(p => p.id === room.host)!.active > 90_000;

// Mutate only the request's local snapshot. The caller commits it with a revision check.
export function move(room: Room, revision: number, cmd: Command, now: number): boolean {
  const {action, target} = cmd;
  const players = room.players;
  const p = players.find(p => p.token === cmd.token);
  const lobby = room.phase === "lobby";
  if (action === "join") {
    if (p) return false;
    requireGame(lobby, "A round is in progress. Join when the host reopens the lobby.");
    requireGame(players.length < 20, "This room is full.");
    const guest = player(cmd, now);
    requireGame(!players.some(p => p.name.toLowerCase() === guest.name.toLowerCase()), "That name is taken. Try another.");
    players.push(guest);
    room.rosterVersion = revision + 1;
    return true;
  }
  requireGame(p, "You no longer have a seat in this room.", 403);
  if (action === "state") {
    if (now - p.active < 20_000) return false;
    p.active = now;
    return true;
  }
  requireGame(cmd.round === room.round, "The round changed. Please try again.");
  const host = p.id === room.host;
  const d = room.deal;
  const changed = "The game has moved on. Check the current round.";
  if (["start", "remove", "reset", "duration"].includes(action)) requireGame(host, "Only the host can do that.", 403);
  if (d?.out?.includes(p.id) && !["reset","claim","judge"].includes(action))
    throw new GameError("Spectators can only vote on the spy’s guess.", 403);
  if (room.minutes && d && ["vote","guess","cast","judge"].includes(action))
    requireGame(cmd.ballot === d.ballot, "Voting has moved on.");
  p.active = now;
  switch (action) {
    case "duration":
      requireGame(lobby, changed);
      requireGame(typeof target === "string" && /^([1-9]|[12][0-9]|30)$/.test(target), "Choose 1 to 30 minutes.", 400);
      room.minutes = Number(target);
      break;
    case "claim":
      requireGame(!host && canClaim(room, now), "The host is back.");
      room.host = p.id;
      break;
    case "remove":
    case "leave": {
      requireGame(lobby, "The player list is locked during a round.");
      const id = action === "leave" ? p.id : target;
      requireGame(action === "leave" || id !== room.host, "Use Leave room to leave.");
      requireGame(players.some(x => x.id === id), "This player has already left.");
      room.players = players.filter(x => x.id !== id);
      if (id === room.host && room.players.length) room.host = (room.players.find(x => !away(x, now)) || room.players[0]).id;
      room.rosterVersion = revision + 1;
      break;
    }
    case "start": {
      requireGame(lobby, changed);
      requireGame(Number.isInteger(cmd.revision) && cmd.revision! >= room.rosterVersion && cmd.revision! <= revision,
        "The player list changed. Check the names and start again.");
      requireGame(players.length >= 3 && players.length <= 20, "You need 3–20 players to start.");
      requireGame(!players.some(p => away(p, now)), "Wait for away players to reconnect or remove them.");
      const location = pick(places.filter(s => !room.recent.includes(s)));
      room.deal = {spy: pick(players).id, location, first: pick(players).id, seen: [], ballots: {}, ballot: 0, out: []};
      room.round++;
      room.phase = "deal";
      room.recent = [location, ...room.recent].slice(0, 12);
      break;
    }
    case "peek":
      requireGame(d && (room.phase === "deal" || room.phase === "talk"), changed);
      return false;
    case "seen":
      requireGame(d && (room.phase === "deal" || room.phase === "talk"), changed);
      if (d.seen.includes(p.id)) return false;
      d.seen.push(p.id);
      if (d.seen.length === players.length) {
        room.phase = "talk";
        d.started = now;
        if (room.minutes) d.deadline = now + room.minutes * 60_000;
      }
      break;
    case "vote":
      requireGame(d && room.phase === "talk", changed);
      if (room.minutes) {
        requireGame(p.id !== d.spy, "Type your location guess to reveal yourself.", 403);
        requireGame(now < d.deadline!, changed);
        d.paused = d.deadline! - now;
        delete d.deadline;
        d.calledBy = p.id;
        d.ballot++;
      } else requireGame(host, "Only the host can open the legacy vote.", 403);
      room.phase = "vote";
      break;
    case "cast": {
      requireGame(d && room.phase === "vote", changed);
      requireGame(!d.ballots[p.id], "Your vote is already in.");
      requireGame(target && target !== p.id && players.some(x => x.id === target) &&
        !d.out?.includes(target) && (!d.runoff || d.runoff.includes(target)), "Choose an eligible player.");
      d.ballots[p.id] = target;
      if (Object.keys(d.ballots).length === players.length - (d.out?.length ?? 0)) {
        if (room.minutes) resolveBallot(room, now);
        // Preserve games started by the previous Pages build until they reset.
        else if (tally(d).accused === d.spy) room.phase = "guess";
        else finish(room, "time");
      }
      break;
    }
    case "guess": {
      requireGame(d && (room.minutes ? room.phase === "talk" && now < d.deadline! : room.phase === "guess"), changed);
      requireGame(p.id === d.spy, "Only the spy can guess.", 403);
      requireGame(typeof target === "string" && target.length <= 80 && spelling(target) &&
        !/[\p{Cc}\p{Cf}]/u.test(target), "Type a location of up to 80 characters.", 400);
      if (!room.groupReview) {
        finish(room, "guess", target.trim());
        break;
      }
      // Freeze the exact submitted text. Only a new round can start a new guess.
      d.paused = d.deadline! - now;
      delete d.deadline;
      d.review = {guess: target.trim(), decisions: {}};
      d.ballot++;
      room.phase = "review";
      break;
    }
    case "judge": {
      requireGame(d?.review && room.phase === "review", changed);
      requireGame(p.id !== d.spy, "The spy can’t vote on their own guess.", 403);
      requireGame(target === "accept" || target === "reject", "Choose whether to accept the guess.", 400);
      requireGame(!d.review.decisions[p.id], "Your decision is already in.");
      d.review.decisions[p.id] = target;
      if (Object.keys(d.review.decisions).length === players.length - 1) finish(room, "guess");
      break;
    }
    case "reset":
      requireGame(!lobby, changed);
      room.phase = "lobby";
      delete room.deal;
      room.rosterVersion = revision + 1;
      break;
    default: throw new GameError("Unknown game action.");
  }
  return true;
}

// A whitelist projection keeps secrets out of polling responses, including the host's.
export function view(room: Room, code: string, revision: number, cmd: Command, now: number): View {
  const p = room.players.find(p => p.token === cmd.token)!;
  const d = room.deal;
  const data: View = {
    code, revision, minutes: room.minutes ?? 8, ballot: d?.ballot ?? 0, round: room.round, phase: room.phase, host: room.host, me: p.id,
    players: room.players.map(x => ({ id: x.id, name: x.name, away: away(x, now), out: !!d?.out?.includes(x.id),
      seen: !!d?.seen.includes(x.id), voted: !!d?.ballots[x.id] })),
    seen: d?.seen.length || 0, voted: d ? Object.keys(d.ballots).length : 0,
    canClaim: room.host !== p.id && canClaim(room, now),
  };
  if (d) {
    if (cmd.action === "peek" && !d.out?.includes(p.id) && ["deal","talk"].includes(room.phase)) data.card = role(d, p.id);
    if (room.minutes && room.phase === "talk") {
      data.mySpy = p.id === d.spy;
      data.remainingMs = Math.max(0, d.deadline! - now);
      data.lastVote = d.lastVote;
    }
    if (room.minutes && room.phase === "vote") {
      data.remainingMs = d.paused;
      data.calledBy = d.calledBy;
      data.runoff = d.runoff;
    }
    if (room.phase === "talk") {
      data.first = d.first;
      if (!room.minutes) data.elapsed = Math.max(0, now - d.started!);
    }
    if (room.phase === "vote") data.myVote = d.ballots[p.id];
    if (room.phase === "review" && d.review) {
      data.remainingMs = d.paused;
      // No vote breakdown or other players’ choices until the decision is final.
      data.review = {
        spy: d.spy, location: d.location, guess: d.review.guess, canJudge: p.id !== d.spy,
        eligible: room.players.length - 1, submitted: Object.keys(d.review.decisions).length,
        myDecision: d.review.decisions[p.id]
      };
    }
    if (room.phase === "guess") {
      data.caught = d.spy;
      if (p.id === d.spy) data.locations = places;
    }
    if (room.phase === "result") data.result = d.result;
  }
  return data;
}
