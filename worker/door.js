// Counts wrong passcodes from one address, so nobody can sit and guess it.
import { DurableObject } from "cloudflare:workers";

const LIMIT = 8;
const WINDOW_MS = 15 * 60 * 1000;

export class Door extends DurableObject {
  async knock(right) {
    const wrong = (await this.ctx.storage.get("wrong")) ?? 0;
    if (wrong >= LIMIT) return "locked";
    if (right) return "ok";
    await this.ctx.storage.put("wrong", wrong + 1);
    if (wrong === 0) await this.ctx.storage.setAlarm(Date.now() + WINDOW_MS);
    return "wrong";
  }

  async alarm() { await this.ctx.storage.deleteAll(); }
}
