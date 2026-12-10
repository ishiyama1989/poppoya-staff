// テスト用のメモリ上のDB（本物のSupabaseには一切つながない）
import type { ExistingRes, PlanMaster, Rule } from "../_lib/decide.js";
import type { Db, LogRow, Settings } from "../_lib/ingest.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export class FakeDb implements Db {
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
