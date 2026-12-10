// テスト用のメモリ上のDB（本物のSupabaseには一切つながない）
import type { ExistingRes, PlanMaster, Rule } from "../_lib/decide.js";
import type { Db, LogRow, Settings } from "../_lib/ingest.js";
import {
  notifyCancellation,
  type CancelledRes,
  type EventRow,
  type NoticeCandidate,
  type NoticeRow,
  type NoticeDb,
  type ReqRow,
  type ResRange,
  type Template,
} from "../_lib/cancelNotice.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export class FakeDb implements Db, NoticeDb {
  // ---- キャンセル通知用（メモリ上）----
  templates: Template[] = [
    { name: "清掃", timings: ["checkout"], start_time: "10:00", end_time: "12:00" },
    { name: "朝食対応", timings: ["every_morning"], start_time: "07:00", end_time: "09:00" },
  ];
  events: EventRow[] = [];
  requests: ReqRow[] = [];
  notices: (NoticeRow & { reservation_id: string; acked_at: string | null; admin_reminded_at: string | null })[] = [];
  owners = ["owner-1"];
  names: Record<string, string> = { "staff-a": "山田", "staff-b": "佐藤", "owner-1": "管理者" };
  pushes: { to: string[]; title: string; body: string }[] = [];
  notified = new Set<string>();
  failNotify = false;
  /** 通知の「いま」（2026-12-20 10:00 JST に固定） */
  nowMs = Date.parse("2026-12-20T10:00:00+09:00");
  async afterCancel(id: string) {
    if (this.failNotify) throw new Error("通知に失敗");
    await notifyCancellation(this, id, this.nowMs);
  }
  async hasNotified(id: string) {
    return this.notified.has(id);
  }
  async markNotified(id: string) {
    this.notified.add(id);
  }
  async getReservationForNotice(id: string): Promise<CancelledRes | null> {
    const r = this.reservations.get(id);
    return r ? (r as unknown as CancelledRes) : null;
  }
  async getConfirmedOverlapping(from: string, to: string, excludeId: string): Promise<ResRange[]> {
    return [...this.reservations.values()]
      .filter((r) => r.status === "confirmed" && r.id !== excludeId && r.checkin_date <= to && r.checkout_date >= from)
      .map((r) => ({ id: r.id, checkin_date: r.checkin_date, checkout_date: r.checkout_date }));
  }
  async getTemplates() {
    return this.templates;
  }
  async getEventsBetween(from: string, to: string) {
    return this.events.filter((e) => e.date >= from && e.date <= to);
  }
  async getPendingRequestsBetween(from: string, to: string) {
    return this.requests.filter((r) => r.date >= from && r.date <= to);
  }
  async insertNotices(reservationId: string, rows: NoticeCandidate[]) {
    const out: NoticeRow[] = [];
    for (const c of rows) {
      const dup = this.notices.some(
        (n) =>
          n.reservation_id === reservationId &&
          n.user_id === c.userId &&
          n.shift_date === c.date &&
          n.shift_title === c.title &&
          n.start_time === c.start
      );
      if (dup) continue;
      const n = {
        id: `n${this.notices.length + 1}`,
        reservation_id: reservationId,
        user_id: c.userId,
        shift_date: c.date,
        shift_title: c.title,
        start_time: c.start,
        end_time: c.end,
        acked_at: null,
        admin_reminded_at: null,
      };
      this.notices.push(n);
      out.push(n);
    }
    return out;
  }
  async getOwnerIds() {
    return this.owners;
  }
  async getNames(ids: string[]) {
    return Object.fromEntries(ids.map((i) => [i, this.names[i] ?? i]));
  }
  async getDueUnacked(from: string, to: string) {
    return this.notices.filter((n) => !n.acked_at && !n.admin_reminded_at && n.shift_date >= from && n.shift_date <= to);
  }
  async markReminded(ids: string[]) {
    for (const n of this.notices) if (ids.includes(n.id)) n.admin_reminded_at = "now";
  }
  async getRecentCancelledIds() {
    return [...this.reservations.values()].filter((r) => r.mail_managed && r.status === "cancelled").map((r) => String(r.id));
  }
  async push(to: string[], title: string, body: string) {
    this.pushes.push({ to, title, body });
  }

  reservations = new Map<string, Row>();
  logs = new Map<string, LogRow>();
  history: { id: string; kind: string; summary: string }[] = [];
  settings: Settings = {
    mode: "on",
    start_at: "2026-12-01T00:00:00+09:00",
    test_booking_nos: ["RYa0nuddsk", "6LAWG9KU", "8TAVN4F9"],
    sync_requested_at: null,
  };
  rules: Rule[] = [];
  plans: PlanMaster[] = [
    { id: "plan:1", name: "素泊まり" },
    { id: "plan:2", name: "朝食付き" },
  ];
  /** true にすると1回だけ「別の処理が先に更新した」状況を再現する */
  raceOnce = false;

  orgId() {
    return "org-1";
  }
  async getSettings() {
    return this.settings;
  }
  async getLogs(ids: string[]) {
    return ids.map((i) => this.logs.get(i)).filter((x): x is LogRow => !!x);
  }
  async claimLog(id: string, reprocess: boolean) {
    const cur = this.logs.get(id);
    if (!cur) {
      this.logs.set(id, { gmail_message_id: id, result: "processing" });
      return true;
    }
    const ok = reprocess ? cur.result !== "processing" : cur.result === "error" || cur.result === "dryrun";
    if (ok) this.logs.set(id, { ...cur, result: "processing" });
    return ok;
  }
  async saveLog(row: LogRow) {
    this.logs.set(row.gmail_message_id, { ...this.logs.get(row.gmail_message_id), ...row });
  }
  private view(r: Row): ExistingRes {
    return r as ExistingRes;
  }
  async findByKey(site: string, no: string) {
    for (const r of this.reservations.values()) if (r.ext_site === site && r.ext_booking_no === no) return this.view(r);
    return null;
  }
  async getReservation(id: string) {
    const r = this.reservations.get(id);
    return r ? this.view(r) : null;
  }
  async findManualCandidates(room: string, ci: string, co: string) {
    return [...this.reservations.values()]
      .filter((r) => !r.mail_managed && r.ext_site == null && r.status === "confirmed" && r.room_type === room && ci < r.checkout_date && r.checkin_date < co)
      .map((r) => this.view(r));
  }
  async findOverlaps(room: string, ci: string, co: string, excludeId: string) {
    return [...this.reservations.values()]
      .filter((r) => r.mail_managed && r.id !== excludeId && r.status === "confirmed" && r.room_type === room && ci < r.checkout_date && r.checkin_date < co)
      .map((r) => this.view(r));
  }
  async getRules() {
    return this.rules;
  }
  async getPlans() {
    return this.plans;
  }
  async insertReservation(row: Row) {
    if (this.raceOnce) {
      // 先に別の処理が同じ予約を登録していた状況
      this.raceOnce = false;
      this.reservations.set(String(row.id), { ...row, mail_sent_at: row.mail_sent_at });
      return false;
    }
    for (const r of this.reservations.values())
      if (r.ext_site === row.ext_site && r.ext_booking_no === row.ext_booking_no && row.ext_site) return false;
    this.reservations.set(String(row.id), { ...row });
    return true;
  }
  async updateReservation(id: string, patch: Row, guard: { mailSentAt: string | null }) {
    const r = this.reservations.get(id);
    if (!r) return false;
    if ((r.mail_sent_at ?? null) !== guard.mailSentAt) return false;
    Object.assign(r, patch);
    return true;
  }
  async addHistory(id: string, kind: string, summary: string) {
    this.history.push({ id, kind, summary });
  }

  /** 手入力の予約を追加する（スタッフが入力済みの想定） */
  addManual(over: Row = {}) {
    const id = `manual:${this.reservations.size + 1}`;
    const r: Row = {
      id,
      org_id: "org-1",
      status: "confirmed",
      mail_managed: false,
      mail_sent_at: null,
      ext_site: null,
      ext_booking_no: null,
      checkin_date: "2027-01-20",
      checkout_date: "2027-01-21",
      room_type: "トレインルーム",
      adults: 1,
      children: 0,
      infants: 0,
      children_total: null,
      guest_name: "手入力 太郎",
      address: "東京都",
      past_stay_count: 3,
      note: "スタッフのメモ",
      payment_method: "onsite",
      payment_amount: 5000,
      ...over,
    };
    this.reservations.set(id, r);
    return r;
  }
}
