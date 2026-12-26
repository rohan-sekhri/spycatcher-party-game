import type { D1Database } from "@cloudflare/workers-types";
import { createRoom, expiry, GameError, move, roomCode, validate, view } from "../lib/game";
import type { Room } from "../lib/game";
import type { Command } from "../lib/types";

const pagesOrigin = "https://rohan-sekhri.github.io";

function cors(request: Request): Record<string,string> {
  const headers: Record<string,string> = { Vary: "Origin" };
  if (request.headers.get("Origin") === pagesOrigin) {
    headers["Access-Control-Allow-Origin"] = pagesOrigin;
    headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type";
    headers["Access-Control-Max-Age"] = "3600";
  }
  return headers;
}

export function OPTIONS(request: Request) {
  return new Response(null, { status: 204, headers: cors(request) });
}

function json(data: unknown, status = 200) {
  return Response.json(data, {status, headers: {
    "Cache-Control": "private, no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
  }});
}

async function POST(request: Request, db: D1Database) {
  const response = await handleGame(request,db);
  for (const [name, value] of Object.entries(cors(request))) response.headers.append(name, value);
  return response;
}

async function handleGame(request: Request,db: D1Database) {
  try {
    if (!request.headers.get("content-type")?.startsWith("application/json") ||
        Number(request.headers.get("content-length")) > 2048) throw new GameError("Invalid request.");
    const raw = await request.text();
    if (raw.length > 2048) throw new GameError("Invalid request.");
    const cmd: Command = JSON.parse(raw);
    if (!cmd || typeof cmd.token !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(cmd.token))
      throw new GameError("Invalid player session.", 403);
    if (cmd.action === "create") {
      const now = Date.now();
      const room = createRoom(cmd, now);
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = roomCode();
        const [, saved] = await db.batch([
          db.prepare("DELETE FROM rooms WHERE code IN (SELECT code FROM rooms WHERE expires < ? LIMIT 200)").bind(now),
          db.prepare("INSERT OR IGNORE INTO rooms (code, revision, expires, data) VALUES (?, 1, ?, ?)").bind(code, now + expiry, JSON.stringify(room)),
        ]);
        if (saved.meta.changes === 1) return json(view(room, code, 1, cmd, now));
      }
      throw new GameError("Couldn’t open a room. Please retry.", 503);
    }
    const code = typeof cmd.code === "string" ? cmd.code.trim().toUpperCase() : "";
    if (!/^[A-Z]{6}$/.test(code)) throw new GameError("Enter the six letters of your room code.");
    // An optimistic compare-and-swap serializes concurrent joins, starts and ballots.
    // After a collision re-read all conditions, including the phase and the round.
    for (let attempt = 0; attempt < 24; attempt++) {
      const now = Date.now();
      const row = await db.prepare("SELECT data, revision FROM rooms WHERE code = ? AND expires > ?")
        .bind(code, now).first<{data:string; revision:number}>();
      if (!row) throw new GameError("Room not found or expired. Check the code.", 404);
      const room: Room = JSON.parse(row.data);
      let rev = row.revision;
      const write = move(room, rev, cmd, now);
      if (room.phase !== "lobby") validate(room);
      if (write) {
        const change = room.players.length === 0
          ? db.prepare("DELETE FROM rooms WHERE code = ? AND revision = ?").bind(code, rev)
          : db.prepare("UPDATE rooms SET revision = revision + 1, expires = ?, data = ? WHERE code = ? AND revision = ?")
            .bind(now + expiry, JSON.stringify(room), code, rev);
        const saved = await change.run();
        if (saved.meta.changes !== 1) continue;
        rev++;
      }
      if (cmd.action === "leave") return json({left:true});
      return json(view(room, code, rev, cmd, now));
    }
    throw new GameError("The room is busy. Try again.", 409);
  } catch (err) {
    if (err instanceof GameError) return json({error:err.message}, err.status);
    if (err instanceof SyntaxError) return json({error:"Invalid request."},400);
    console.error("Game request failed", err instanceof Error ? err.name : "Unknown error");
    return json({error:"Couldn’t sync this room. Please try again."}, 503);
  }
}

export default {
  async fetch(request: Request, env: {DB:D1Database}) {
    if (new URL(request.url).pathname !== "/api/game") return new Response(null, {status:404});
    if (request.method === "OPTIONS") return OPTIONS(request);
    if (request.method === "POST") return POST(request,env.DB);
    return new Response(null, {status:405, headers:{Allow:"POST, OPTIONS"}});
  },
};
