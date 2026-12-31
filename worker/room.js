// One linked game between two phones. It deals the secret cards and judges guesses,
// so neither phone is ever told the other's secret until the game is over.
import { DurableObject } from "cloudflare:workers";
import { randomBelow } from "../public/js/game.js";

const LIFE_MS = 24 * 60 * 60 * 1000;   // a room closes after a day without play
const AWAY_MS = 50 * 1000;             // phones say hello every 20 seconds
const FULL = 4003, GONE = 4004;

const emptySeat = () => ({ token: null, down: [] });

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Answered without waking the room, which keeps it free.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.blockConcurrencyWhile(async () => { this.room = (await ctx.storage.get("room")) ?? null; });
  }

  /** `pack` is a copy of a photo pack, so editing it cannot upset a game being played. */
  async create(code, packId, ids, pack) {
    if (this.room) return false;
    this.room = { code, packId, ids, round: 0, seats: [emptySeat(), emptySeat()], keepUntil: 0 };
    this.deal();
    if (pack) await this.ctx.storage.put("pack", pack);
    await this.keep();
    return true;
  }

  async pack() { return (await this.ctx.storage.get("pack")) ?? null; }

  exists() { return Boolean(this.room); }

  async fetch() {
    if (!this.room) return new Response(null, { status: 404 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ seat: null, since: Date.now() });
    return new Response(null, { status: 101, webSocket: client });
  }

  async alarm() {
    this.room = null;
    for (const ws of this.ctx.getWebSockets()) ws.close(GONE, "closed");
    await this.ctx.storage.deleteAll();
  }

  async webSocketMessage(ws, raw) {
    if (!this.room) return ws.close(GONE, "closed");
    if (typeof raw !== "string" || raw.length > 4000) return;
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    if (!message || typeof message !== "object") return;

    if (message.type === "hello") return this.hello(ws, message);
    const { seat } = ws.deserializeAttachment();
    if (seat === null) return;
    if (message.type === "leave") return this.leave(ws, seat);
    if (message.round !== this.room.round) return; // sent before the last New Game

    if (message.type === "down") {
      this.room.seats[seat].down = this.clean(message.down);
      await this.keep();
      this.tell(1 - seat);
    } else if (message.type === "guess") {
      await this.guess(seat, message.id);
    } else if (message.type === "new") {
      this.deal();
      await this.keep();
      this.tell(seat);
      this.tell(1 - seat, { kind: "new" });
    }
  }

  async webSocketClose(ws) { this.gone(ws); }
  async webSocketError(ws) { this.gone(ws); }

  gone(ws) {
    const { seat } = ws.deserializeAttachment() ?? {};
    if (this.room && seat !== null && seat !== undefined) this.tell(1 - seat, undefined, ws);
  }

  /** Sits a phone down: back in its own seat, or in one that is free. */
  async hello(ws, { token, round, down }) {
    const { seats } = this.room;
    let seat = typeof token === "string" ? seats.findIndex((s) => s.token === token) : -1;
    if (seat === -1) {
      seat = seats.findIndex((s) => !s.token);
      // Someone who changed browser or phone can take back a seat nobody is using.
      if (seat === -1) seat = seats.findIndex((_, i) => !this.isHere(i));
      if (seat === -1) return ws.close(FULL, "full");
      seats[seat].token = crypto.randomUUID();
    } else if (round === this.room.round) {
      seats[seat].down = this.clean(down); // cards turned while the phone was offline
    }
    ws.serializeAttachment({ ...ws.deserializeAttachment(), seat });
    await this.keep();
    this.tell(seat);
    this.tell(1 - seat);
  }

  async leave(ws, seat) {
    this.room.seats[seat] = emptySeat();
    this.deal();
    await this.keep();
    for (const other of this.socketsOf(seat)) {
      other.serializeAttachment({ ...other.deserializeAttachment(), seat: null });
      other.close(1000, "left");
    }
    this.tell(1 - seat, { kind: "left" });
  }

  async guess(seat, id) {
    const { seats, secrets, ids, result } = this.room;
    if (result || !seats[1 - seat].token || !ids.includes(id)) return;
    if (id === secrets[1 - seat]) {
      this.room.result = { winner: seat };
      await this.keep();
      this.tell(0);
      this.tell(1);
    } else {
      seats[seat].down = this.clean([...seats[seat].down, id]);
      await this.keep();
      this.tell(seat, { kind: "wrong", by: "you", id });
      this.tell(1 - seat, { kind: "wrong", by: "them", id });
    }
  }

  /** A new round: two different secrets, every card face up. */
  deal() {
    const { ids, seats } = this.room;
    const first = randomBelow(ids.length);
    const second = (first + 1 + randomBelow(ids.length - 1)) % ids.length;
    this.room.secrets = [ids[first], ids[second]];
    this.room.round += 1;
    this.room.result = null;
    for (const seat of seats) seat.down = [];
  }

  clean(down) {
    return Array.isArray(down) ? [...new Set(down)].filter((id) => this.room.ids.includes(id)) : [];
  }

  async keep() {
    const until = Date.now() + LIFE_MS;
    if (until - this.room.keepUntil > 60 * 60 * 1000) {
      this.room.keepUntil = until;
      await this.ctx.storage.setAlarm(until);
    }
    await this.ctx.storage.put("room", this.room);
  }

  socketsOf(seat, except) {
    return this.ctx.getWebSockets().filter((ws) => ws !== except && ws.readyState === WebSocket.OPEN && ws.deserializeAttachment()?.seat === seat);
  }

  isHere(seat, except) {
    return this.socketsOf(seat, except).some((ws) => {
      const last = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? ws.deserializeAttachment().since;
      return Date.now() - last < AWAY_MS;
    });
  }

  tell(seat, note, except) {
    const { packId, round, seats, secrets, result, ids } = this.room;
    const text = JSON.stringify({
      type: "state",
      packId, round, note,
      token: seats[seat].token,
      secret: secrets[seat],
      down: seats[seat].down,
      them: {
        joined: Boolean(seats[1 - seat].token),
        here: this.isHere(1 - seat, except),
        left: ids.length - seats[1 - seat].down.length,
      },
      result: result && { won: result.winner === seat, theirSecret: secrets[1 - seat] },
    });
    for (const ws of this.socketsOf(seat, except)) {
      try { ws.send(text); } catch { /* that phone has just gone */ }
    }
  }
}
