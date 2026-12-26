import type {
  D1Database, DurableObjectNamespace, DurableObjectState, WebSocket as Socket,
  Request as WorkerRequest, Response as WorkerResponse
} from "@cloudflare/workers-types";
import { advance, createRoom, expiry, GameError, move, roomCode, validate, view } from "../lib/game";
import type { Room } from "../lib/game";
import { protocol, type Command } from "../lib/types";

declare const WebSocketPair: typeof import("@cloudflare/workers-types").WebSocketPair;
type Env = {DB: D1Database; LIVE: DurableObjectNamespace};
type Connection = {code: string; version?: number; token?: string; active: number};
const pagesOrigin = "https://rohan-sekhri.github.io";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function cors(request: WorkerRequest): Record<string,string> {
  const headers: Record<string,string> = { Vary: "Origin" };
  if (request.headers.get("Origin") === pagesOrigin) {
    headers["Access-Control-Allow-Origin"] = pagesOrigin;
    headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type";
    headers["Access-Control-Max-Age"] = "3600";
  }
  return headers;
}

function json(data: unknown, status = 200) {
  return Response.json(data, {status, headers: {
    "Cache-Control": "private, no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
  }});
}
function failure(err: unknown) {
  if (err instanceof GameError) return json({error:err.message}, err.status);
  if (err instanceof SyntaxError) return json({error:"Invalid request."},400);
  console.error("Game request failed", err instanceof Error ? err.name : "Unknown error");
  return json({error:"Couldn’t sync this room. Please try again."}, 503);
}

async function create(cmd: Command, db: D1Database) {
  const now = Date.now();
  const room = createRoom(cmd, now);
  // Older Pages clients keep their original rules during the two-stage rollout.
  if (cmd.protocol !== 2 && cmd.protocol !== protocol) delete room.minutes;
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

// One hibernating Durable Object per room. D1 remains the source of truth.
// WebSocket attachments survive hibernation and avoid writing presence per phone.
export class RoomHub {
  constructor(private ctx: DurableObjectState, private env: Env) {}

  async fetch(request: WorkerRequest) {
    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const params = new URL(request.url).searchParams;
      const code = params.get("room")!;
      const version = params.get("v") === String(protocol) ? protocol : 2;
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({code, version, active:0});
      return new Response(null, {status:101, webSocket:client} as ResponseInit);
    }
    try {
      return json(await this.sync(await request.json<Command>()));
    } catch (err) { return failure(err); }
  }

  async webSocketMessage(ws: Socket, message: string | ArrayBuffer) {
    const session: Connection = ws.deserializeAttachment();
    // Credentials are sent once in a TLS-protected message, never in a URL.
    if (typeof message !== "string" || (session.token ? message !== "." : !uuid.test(message))) {
      ws.close(4003, "Invalid session");
      return;
    }
    const token = session.token ?? message;
    try {
      const snapshot = await this.sync({action:"state", code:session.code, protocol:session.version ?? 2, token}, ws);
      ws.send(JSON.stringify(snapshot));
    } catch (err) {
      const status = err instanceof GameError ? err.status : 503;
      ws.close(status === 403 || status === 404 || status === 426 ? 4003 : 1011, "Reconnect");
    }
  }
  webSocketClose(ws: Socket, code: number) {
    if (code !== 1006) ws.close(1000, "Closed");
  }
  webSocketError(ws: Socket) { ws.close(1011, "Reconnect"); }

  private presence(room: Room) {
    for (const ws of this.ctx.getWebSockets()) {
      const info: Connection = ws.deserializeAttachment();
      const player = room.players.find(p => p.token === info.token);
      if (player) player.active = Math.max(player.active, info.active);
    }
  }
  private broadcast(room: Room, code: string, rev: number, now: number, skip?: Socket) {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === skip) continue;
      const {token}: Connection = ws.deserializeAttachment();
      if (!token) continue;
      try {
        if (!room.players.some(p => p.token === token)) {
          ws.close(4003, "Seat closed");
          continue;
        }
        // Never forward a caller's response. Cards, votes and roles are private.
        ws.send(JSON.stringify(view(room, code, rev, {action:"state",token}, now)));
      } catch { /* A closing socket must not fail a committed move. */ }
    }
  }

  private async sync(cmd: Command, ws?: Socket) {
    const code = cmd.code!;
    const db = this.env.DB;
    // Recheck round, ballot and permissions if concurrent actions raced in D1.
    for (let attempt = 0; attempt < 24; attempt++) {
      const row = await db.prepare("SELECT data, revision FROM rooms WHERE code = ? AND expires > ?")
        .bind(code, Date.now()).first<{data:string; revision:number}>();
      if (!row) throw new GameError("Room not found or expired. Check the code.", 404);
      const now = Date.now();
      const room: Room = JSON.parse(row.data);
      // Keep older tabs playing together until GitHub Pages has updated.
      const version = room.groupReview ? protocol : room.minutes ? 2 : 1;
      if (version !== (cmd.protocol ?? 1))
        throw new GameError("This room uses a different game version. Refresh the game and create a new room.", 426);
      let rev = row.revision;
      // Persist everyone's presence in a single occasional write, so a phone
      // briefly switching apps retains its grace period for host recovery.
      const checkpoint = ws && room.players.every(p => now - p.active >= 45_000);
      let returning = false;
      this.presence(room);
      const member = room.players.find(p => p.token === cmd.token);
      if (ws) {
        if (!member) throw new GameError("This seat is no longer available.", 403);
        returning = now - member.active > 60_000;
        ws.serializeAttachment({code, version:cmd.protocol, token:cmd.token, active:now});
        member.active = now;
      }
      const expired = !!member && advance(room, now);
      const write = expired || move(room, rev, cmd, now) || checkpoint;
      if (room.phase !== "lobby") validate(room);
      if (write) {
        const change = room.players.length === 0
          ? db.prepare("DELETE FROM rooms WHERE code = ? AND revision = ?").bind(code, rev)
          : db.prepare("UPDATE rooms SET revision = revision + 1, expires = ?, data = ? WHERE code = ? AND revision = ?")
            .bind(now + expiry, JSON.stringify(room), code, rev);
        if ((await change.run()).meta.changes !== 1) continue;
        rev++;
      }
      if (write || returning) this.broadcast(room, code, rev, now, ws);
      if (expired && cmd.action !== "state") throw new GameError("Time’s up. The spy won.", 409);
      if (cmd.action === "leave") return {left:true};
      return view(room, code, rev, cmd, now);
    }
    throw new GameError("The room is busy. Try again.", 409);
  }
}

async function post(request: WorkerRequest, env: Env): Promise<Response|WorkerResponse> {
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
      Number(request.headers.get("content-length")) > 2048) throw new GameError("Invalid request.");
  const raw = await request.text();
  if (raw.length > 2048) throw new GameError("Invalid request.");
  const cmd: Command = JSON.parse(raw);
  if (!cmd || typeof cmd.token !== "string" || !uuid.test(cmd.token))
    throw new GameError("Invalid player session.", 403);
  if (cmd.action === "create") return create(cmd, env.DB);
  const code = typeof cmd.code === "string" ? cmd.code.trim().toUpperCase() : "";
  if (!/^[A-Z]{6}$/.test(code)) throw new GameError("Enter the six letters of your room code.");
  return env.LIVE.getByName(code).fetch("https://room/game", {
    method:"POST", body: JSON.stringify({...cmd,code})
  });
}

export default {
  async fetch(request: WorkerRequest, env: Env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/game") return new Response(null, {status:404});
    if (request.method === "OPTIONS") return new Response(null, {status:204, headers:cors(request)});
    if (request.method === "GET" && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const origin = request.headers.get("Origin");
      const local = ["localhost","127.0.0.1","[::1]"].includes(url.hostname);
      if (origin && origin !== pagesOrigin && !local) return new Response(null, {status:403});
      const code = url.searchParams.get("room") ?? "";
      if (!/^[A-Z]{6}$/.test(code)) return new Response(null, {status:400});
      return env.LIVE.getByName(code).fetch(request);
    }
    if (request.method !== "POST") return new Response(null, {status:405, headers:{Allow:"POST, OPTIONS, GET"}});
    const response = await post(request, env).catch(failure);
    const output = new Response(response.body as BodyInit, {status:response.status, headers:[...response.headers]});
    for (const [name, value] of Object.entries(cors(request))) output.headers.set(name,value);
    return output;
  },
};
