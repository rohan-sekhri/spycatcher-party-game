import type { Card, Command, Phase, Result, View } from "./types";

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
};
export type Room = {
  round: number; phase: Phase; players: Player[]; host: string; rosterVersion: number;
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
  return {round: 0, phase: "lobby", players: [leader], host: leader.id, rosterVersion: 1, recent: []};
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
  return {counts, accused: tied.length === 1 ? tied[0] : null};
}
function finish(room: Room, guess?: string) {
  const d = room.deal!;
  d.result = {...tally(d), spy: d.spy, location: d.location, guess,
    winner: guess && guess !== d.location ? "group" : "spy"};
  room.phase = "result";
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
  if (["start", "remove", "reset", "vote"].includes(action)) requireGame(host, "Only the host can do that.", 403);
  p.active = now;
  switch (action) {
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
      room.deal = {spy: pick(players).id, location, first: pick(players).id, seen: [], ballots: {}};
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
      }
      break;
    case "vote":
      requireGame(room.phase === "talk", "Wait until everyone has opened their card.");
      room.phase = "vote";
      break;
    case "cast": {
      requireGame(d && room.phase === "vote", changed);
      requireGame(!d.ballots[p.id], "Your vote is already in.");
      requireGame(target && target !== p.id && players.some(x => x.id === target), "Choose another player.");
      d.ballots[p.id] = target;
      if (Object.keys(d.ballots).length === players.length) {
        if (tally(d).accused === d.spy) room.phase = "guess";
        else finish(room);
      }
      break;
    }
    case "guess":
      requireGame(d && room.phase === "guess", changed);
      requireGame(p.id === d.spy, "Only the spy can guess.", 403);
      requireGame(target && places.includes(target), "Choose a location from the list.");
      finish(room, target);
      break;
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
    code, revision, round: room.round, phase: room.phase, host: room.host, me: p.id,
    players: room.players.map(x => ({ id: x.id, name: x.name, away: away(x, now),
      seen: !!d?.seen.includes(x.id), voted: !!d?.ballots[x.id] })),
    seen: d?.seen.length || 0, voted: d ? Object.keys(d.ballots).length : 0,
    canClaim: room.host !== p.id && canClaim(room, now),
  };
  if (d) {
    if (cmd.action === "peek") data.card = role(d, p.id);
    if (room.phase === "talk") {
      data.first = d.first;
      data.elapsed = Math.max(0, now - d.started!);
    }
    if (room.phase === "vote") data.myVote = d.ballots[p.id];
    if (room.phase === "guess") {
      data.caught = d.spy;
      if (p.id === d.spy) data.locations = places;
    }
    if (room.phase === "result") data.result = d.result;
  }
  return data;
}
