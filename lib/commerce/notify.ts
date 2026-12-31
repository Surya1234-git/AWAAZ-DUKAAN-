// In-app notifications. External channels (email/SMS/WhatsApp) can be plugged in through `channels`, but none is registered
// by default: they need configured services and the recipient's consent. A notification failure never breaks the business action.
import type { Db } from "./db.ts";
import type { Bilingual, Notification } from "./types.ts";
import { nowIso, rid, detId } from "./util.ts";

export type Recipient = { type: Notification["recipientType"]; id: string };
export type NotifyInput = {
  to: Recipient;
  event: string;
  title: Bilingual;
  body: Bilingual;
  link?: string;
  orderId?: string;
  complaintId?: string;
  /** When set, the same (event, recipient, onceKey) is only ever delivered once. */
  onceKey?: string;
};

export interface ExternalChannel {
  name: string;
  /** Return false if this channel is not configured or the recipient has not consented. */
  enabled(to: Recipient): Promise<boolean>;
  send(to: Recipient, n: NotifyInput): Promise<void>;
}
export const channels: ExternalChannel[] = [];

export const OPS: Recipient = { type: "admin", id: "ops" };

export async function notify(db: Db, n: NotifyInput): Promise<void> {
  try {
    const doc: Notification = {
      id: n.onceKey ? detId("NTF", n.event, n.to.type, n.to.id, n.onceKey) : rid("NTF", 6),
      version: 1,
      createdAt: nowIso(),
      recipientType: n.to.type,
      recipientId: n.to.id,
      event: n.event,
      title: n.title,
      body: n.body,
      link: n.link,
      orderId: n.orderId,
      complaintId: n.complaintId,
      read: false,
    };
    const created = await db.insertIfAbsent("notifications", doc);
    if (!created) return;
    for (const ch of channels) {
      try {
        if (await ch.enabled(n.to)) await ch.send(n.to, n);
      } catch (e) {
        console.warn(`[notify] ${ch.name} failed:`, (e as Error).message);
      }
    }
  } catch (e) {
    console.warn("[notify] could not store notification:", (e as Error).message);
  }
}

export const listNotifications = (db: Db, to: Recipient, limit = 50) => db.list<Notification>("notifications", { recipientType: to.type, recipientId: to.id }, { limit });

export async function markRead(db: Db, to: Recipient, ids?: string[]): Promise<number> {
  const all = await listNotifications(db, to, 200);
  let n = 0;
  for (const x of all) {
    if (x.read || (ids && !ids.includes(x.id))) continue;
    try {
      await db.batch([{ kind: "cas", coll: "notifications", doc: { ...x, read: true }, expected: x.version }]);
      n++;
    } catch {
      /* someone else updated it; fine */
    }
  }
  return n;
}
