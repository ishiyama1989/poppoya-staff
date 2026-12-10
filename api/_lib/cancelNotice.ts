// 予約がキャンセルされたときの通知。
//  1) その予約が不要にするシフト（清掃・朝食など）に入っているスタッフへ「なくなりました」を通知し、承認を求める
//  2) 管理者へキャンセルを通知する
//  3) 前日になっても承認していないスタッフがいれば、管理者へ再通知する
// ※ シフト・依頼・勤怠のデータは変更しません（通知用のテーブルに追記するだけ）。
// DBへのアクセスは NoticeDb 越しに行う（本番は db.ts、テストはメモリ上の偽物）。

// ---- 日付の道具（日本時間）----
const JST_MS = 9 * 60 * 60 * 1000;
export const todayJst = (now: number = Date.now()): string => new Date(now + JST_MS).toISOString().slice(0, 10);
export function addDays(date: string, n: number): string {
  const t = Date.parse(`${date}T00:00:00Z`) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

// ---- シフトの展開（src/components/Calendar.tsx の expandTemplate と同じルール）----
export type Timing = "checkin" | "checkout" | "every_morning" | "middle_day";

export interface Template {
  name: string;
  timings: string[];
  start_time: string;
  end_time: string;
}
export interface Slot {
  date: string;
  title: string;
  start: string;
  end: string;
}

function datesForTiming(timing: string, checkin: string, checkout: string): string[] {
  const out: string[] = [];
  switch (timing as Timing) {
    case "checkin":
      return [checkin];
    case "checkout":
      return [checkout];
    case "every_morning":
      for (let d = addDays(checkin, 1); d <= checkout; d = addDays(d, 1)) out.push(d);
      return out;
    case "middle_day":
      for (let d = addDays(checkin, 1); d < checkout; d = addDays(d, 1)) out.push(d);
      return out;
    default:
      return out;
  }
}

export function expandTemplate(t: Template, checkin: string, checkout: string): Slot[] {
  const dates = new Set<string>();
  for (const timing of t.timings) for (const d of datesForTiming(timing, checkin, checkout)) dates.add(d);
  return [...dates].map((date) => ({ date, title: t.name, start: t.start_time, end: t.end_time }));
}

const slotKey = (s: { date: string; title: string; start: string; end: string }) => `${s.date}|${s.title}|${s.start}|${s.end}`;

export interface ResRange {
  id: string;
  checkin_date: string;
  checkout_date: string;
}
export interface EventRow {
  id: string;
  date: string;
  title: string;
  start_time: string;
  end_time: string;
  assignee_ids: string[];
}
export interface ReqRow {
  id: string;
  date: string;
  title: string;
  start_time: string;
  end_time: string;
  to_user_id: string;
}

export interface NoticeCandidate {
  userId: string;
  eventId: string | null;
  requestId: string | null;
  date: string;
  title: string;
  start: string;
  end: string;
}

/**
 * キャンセルで不要になるシフトと、そこに入っている（または依頼中の）スタッフを求める。
 * ・ほかの有効な予約でも同じ日・同じ業務が必要なら「不要」にはならない（通知しない）
 * ・今日より前の日付は対象外
 */
export function planNotices(
  res: ResRange,
  others: ResRange[],
  templates: Template[],
  events: EventRow[],
  requests: ReqRow[],
  today: string
): NoticeCandidate[] {
  const mine = templates.flatMap((t) => expandTemplate(t, res.checkin_date, res.checkout_date)).filter((s) => s.date >= today);
  const stillNeeded = new Set(
    others.flatMap((o) => templates.flatMap((t) => expandTemplate(t, o.checkin_date, o.checkout_date))).map(slotKey)
  );
  const out = new Map<string, NoticeCandidate>();
  for (const s of mine) {
    if (stillNeeded.has(slotKey(s))) continue;
    for (const e of events) {
      if (e.date !== s.date || e.title !== s.title || e.start_time !== s.start || e.end_time !== s.end) continue;
      for (const userId of e.assignee_ids ?? []) {
        out.set(`${userId}|${slotKey(s)}`, { userId, eventId: e.id, requestId: null, date: s.date, title: s.title, start: s.start, end: s.end });
      }
    }
    for (const r of requests) {
      if (r.date !== s.date || r.title !== s.title || r.start_time !== s.start || r.end_time !== s.end) continue;
      const key = `${r.to_user_id}|${slotKey(s)}`;
      if (!out.has(key)) out.set(key, { userId: r.to_user_id, eventId: null, requestId: r.id, date: s.date, title: s.title, start: s.start, end: s.end });
    }
  }
  return [...out.values()].sort((a, b) => (a.date === b.date ? a.start.localeCompare(b.start) : a.date.localeCompare(b.date)));
}

// ---- DBの窓口 ----
export interface CancelledRes extends ResRange {
  status: string;
  room_type: string;
  ext_site: string | null;
}
export interface NoticeRow {
  id: string;
  user_id: string;
  shift_date: string;
  shift_title: string;
  start_time: string;
  end_time: string;
}

export interface NoticeDb {
  orgId(): string;
  /** その予約のキャンセル通知をすでに送ったか */
  hasNotified(reservationId: string): Promise<boolean>;
  markNotified(reservationId: string, summary: string): Promise<void>;
  getReservationForNotice(id: string): Promise<CancelledRes | null>;
  /** 期間に重なる、有効（confirmed）な別の予約 */
  getConfirmedOverlapping(from: string, to: string, excludeId: string): Promise<ResRange[]>;
  getTemplates(): Promise<Template[]>;
  getEventsBetween(from: string, to: string): Promise<EventRow[]>;
  getPendingRequestsBetween(from: string, to: string): Promise<ReqRow[]>;
  /** 新しく追加できた通知だけ返す（すでにある通知は追加しない） */
  insertNotices(reservationId: string, rows: NoticeCandidate[]): Promise<NoticeRow[]>;
  getOwnerIds(): Promise<string[]>;
  getNames(ids: string[]): Promise<Record<string, string>>;
  /** 期間内で、未承認・未再通知の通知 */
  getDueUnacked(fromDate: string, toDate: string): Promise<NoticeRow[]>;
  markReminded(ids: string[]): Promise<void>;
  /** 直近にキャンセルされたメール連携の予約（通知の取りこぼし救済用） */
  getRecentCancelledIds(sinceIso: string): Promise<string[]>;
  push(userIds: string[], title: string, body: string): Promise<void>;
}

const SITE_LABEL: Record<string, string> = { rakuten: "楽天トラベル", jalan: "じゃらん", own_site: "自社サイト" };

export interface NotifyResult {
  skipped?: string;
  staffNotified: number;
  notices: number;
}

/** キャンセル済みの予約について、スタッフと管理者へ通知する。同じ予約には1回だけ（何度呼んでも安全） */
export async function notifyCancellation(db: NoticeDb, reservationId: string, now: number = Date.now()): Promise<NotifyResult> {
  const none = (skipped: string): NotifyResult => ({ skipped, staffNotified: 0, notices: 0 });
  const res = await db.getReservationForNotice(reservationId);
  if (!res) return none("予約が見つかりません");
  if (res.status !== "cancelled") return none("キャンセルではありません");
  if (await db.hasNotified(reservationId)) return none("通知済みです");

  const today = todayJst(now);
  // すでに終わった日程のキャンセルは通知しない
  if (res.checkout_date < today) return none("過去の予約です");

  const from = res.checkin_date < today ? today : res.checkin_date;
  const to = res.checkout_date;
  const [templates, others, events, requests] = await Promise.all([
    db.getTemplates(),
    db.getConfirmedOverlapping(from, to, reservationId),
    db.getEventsBetween(from, to),
    db.getPendingRequestsBetween(from, to),
  ]);
  const cands = planNotices(res, others, templates, events, requests, today);
  const created = cands.length > 0 ? await db.insertNotices(reservationId, cands) : [];

  // スタッフへ（1人1通。複数あれば件数でまとめる）
  const byUser = new Map<string, NoticeRow[]>();
  for (const n of created) byUser.set(n.user_id, [...(byUser.get(n.user_id) ?? []), n]);
  for (const [userId, list] of byUser) {
    const first = list[0];
    const body =
      list.length === 1
        ? `${md(first.shift_date)} ${first.shift_title}（${first.start_time}〜${first.end_time}）は予約のキャンセルでなくなりました。アプリで「承認」を押してください`
        : `${list.length}件のシフトが予約のキャンセルでなくなりました。アプリで「承認」を押してください`;
    await db.push([userId], "シフトがなくなりました", body);
  }

  // 管理者へ
  const owners = await db.getOwnerIds();
  const site = res.ext_site ? (SITE_LABEL[res.ext_site] ?? "予約サイト") : "予約";
  const people = byUser.size;
  const summary = `${md(res.checkin_date)}〜${md(res.checkout_date)} ${res.room_type}（${site}）`;
  const effect = created.length > 0 ? `影響するシフト${created.length}件・${people}名に通知しました` : "シフトへの影響はありません";
  await db.push(owners, "予約がキャンセルされました", `${summary}／${effect}`);

  await db.markNotified(reservationId, `キャンセル通知: ${effect}`);
  return { staffNotified: people, notices: created.length };
}

export interface RemindResult {
  reminded: number;
  swept: number;
}

/**
 * 毎日の定期処理。
 *  ・直近にキャンセルされたのに通知できていない予約があれば、通知する（取りこぼし救済）
 *  ・明日（または今日）のシフトで、まだ承認していないスタッフがいれば、管理者へ再通知する（1通知につき1回）
 */
export async function runDaily(db: NoticeDb, now: number = Date.now()): Promise<RemindResult> {
  const today = todayJst(now);
  let swept = 0;
  for (const id of await db.getRecentCancelledIds(new Date(now - 3 * 86_400_000).toISOString())) {
    const r = await notifyCancellation(db, id, now);
    if (!r.skipped) swept++;
  }

  const due = await db.getDueUnacked(today, addDays(today, 1));
  if (due.length === 0) return { reminded: 0, swept };
  const names = await db.getNames([...new Set(due.map((d) => d.user_id))]);
  const byShift = new Map<string, NoticeRow[]>();
  for (const n of due) {
    const k = `${n.shift_date}|${n.shift_title}`;
    byShift.set(k, [...(byShift.get(k) ?? []), n]);
  }
  const owners = await db.getOwnerIds();
  for (const list of byShift.values()) {
    const who = list.map((n) => names[n.user_id] ?? "スタッフ").join("・");
    await db.push(
      owners,
      "キャンセル通知が未承認です",
      `${md(list[0].shift_date)} ${list[0].shift_title}：${who}さんがまだ承認していません`
    );
  }
  await db.markReminded(due.map((d) => d.id));
  return { reminded: due.length, swept };
}
