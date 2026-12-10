// Supabase（service role）につなぐDB実装。サーバー側（Vercel Functions）だけで使う。
// service role のキーはVercelの環境変数にだけ置き、ソースコードやGitHubには書かない。
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ExistingRes, PlanMaster, Rule } from "./decide.js";
import type { Db, LogRow, Settings } from "./ingest.js";
import {
  notifyCancellation,
  type CancelledRes,
  type EventRow,
  type NoticeCandidate,
  type NoticeDb,
  type NoticeRow,
  type ReqRow,
  type ResRange,
  type Template,
} from "./cancelNotice.js";

const RES_COLS =
  "id,status,mail_managed,mail_sent_at,checkin_date,checkout_date,room_type,adults,children,infants,children_total,guest_name";
const STALE_PROCESSING_MS = 5 * 60 * 1000;

export function serviceClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("server not configured");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** 1社専用運用のため、環境変数 ORG_ID があればそれ、なければ最初の組織を使う */
export async function resolveOrgId(sb: SupabaseClient): Promise<string> {
  if (process.env.ORG_ID) return process.env.ORG_ID;
  const { data, error } = await sb.from("organizations").select("id").order("created_at").limit(1).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("organization not found");
  return data.id as string;
}

export class SupabaseDb implements Db, NoticeDb {
  private sb: SupabaseClient;
  private org: string;
  constructor(sb: SupabaseClient, org: string) {
    this.sb = sb;
    this.org = org;
  }

  orgId() {
    return this.org;
  }

  async getSettings(): Promise<Settings> {
    const read = () =>
      this.sb.from("mail_import_settings").select("mode,start_at,test_booking_nos,sync_requested_at").eq("org_id", this.org).maybeSingle();
    let { data, error } = await read();
    if (error) throw error;
    if (!data) {
      // 初期状態は必ず OFF
      await this.sb.from("mail_import_settings").upsert({ org_id: this.org }, { onConflict: "org_id", ignoreDuplicates: true });
      ({ data, error } = await read());
      if (error) throw error;
    }
    return {
      mode: (data?.mode ?? "off") as Settings["mode"],
      start_at: data?.start_at ?? null,
      test_booking_nos: (data?.test_booking_nos as string[]) ?? [],
      sync_requested_at: data?.sync_requested_at ?? null,
    };
  }

  async getLogs(ids: string[]): Promise<LogRow[]> {
    if (ids.length === 0) return [];
    const { data, error } = await this.sb
      .from("mail_import_log")
      .select("gmail_message_id,result,updated_at")
      .eq("org_id", this.org)
      .in("gmail_message_id", ids);
    if (error) throw error;
    return (data ?? []) as LogRow[];
  }

  async claimLog(id: string, reprocess: boolean): Promise<boolean> {
    const ins = await this.sb.from("mail_import_log").insert({ org_id: this.org, gmail_message_id: id, result: "processing" });
    if (!ins.error) return true;
    if (ins.error.code !== "23505") throw ins.error; // 重複以外のエラー

    const { data, error } = await this.sb
      .from("mail_import_log")
      .select("result,updated_at")
      .eq("org_id", this.org)
      .eq("gmail_message_id", id)
      .maybeSingle();
    if (error) throw error;
    if (!data) return false;
    const stale = Date.now() - Date.parse(data.updated_at) > STALE_PROCESSING_MS;
    const allowed = data.result === "processing" ? stale : reprocess ? true : data.result === "error" || data.result === "dryrun";
    if (!allowed) return false;
    // 現在の状態が変わっていないときだけ「処理中」に更新する（同時実行の排他）
    const upd = await this.sb
      .from("mail_import_log")
      .update({ result: "processing", updated_at: new Date().toISOString() })
      .eq("org_id", this.org)
      .eq("gmail_message_id", id)
      .eq("result", data.result)
      .eq("updated_at", data.updated_at)
      .select("id");
    if (upd.error) throw upd.error;
    return (upd.data?.length ?? 0) > 0;
  }

  async saveLog(row: LogRow): Promise<void> {
    const clean: Record<string, unknown> = { org_id: this.org, updated_at: new Date().toISOString() };
    for (const [k, v] of Object.entries(row)) if (v !== undefined) clean[k] = v;
    const { error } = await this.sb.from("mail_import_log").upsert(clean, { onConflict: "org_id,gmail_message_id" });
    if (error) throw error;
  }

  async findByKey(site: string, no: string): Promise<ExistingRes | null> {
    const { data, error } = await this.sb
      .from("reservations")
      .select(RES_COLS)
      .eq("org_id", this.org)
      .eq("ext_site", site)
      .eq("ext_booking_no", no)
      .maybeSingle();
    if (error) throw error;
    return (data as ExistingRes | null) ?? null;
  }

  async getReservation(id: string): Promise<ExistingRes | null> {
    const { data, error } = await this.sb.from("reservations").select(RES_COLS).eq("org_id", this.org).eq("id", id).maybeSingle();
    if (error) throw error;
    return (data as ExistingRes | null) ?? null;
  }

  async findManualCandidates(room: string, checkin: string, checkout: string): Promise<ExistingRes[]> {
    const { data, error } = await this.sb
      .from("reservations")
      .select(RES_COLS)
      .eq("org_id", this.org)
      .eq("mail_managed", false)
      .is("ext_site", null)
      .eq("status", "confirmed")
      .eq("room_type", room)
      .lt("checkin_date", checkout)
      .gt("checkout_date", checkin);
    if (error) throw error;
    return (data ?? []) as ExistingRes[];
  }

  async findOverlaps(room: string, checkin: string, checkout: string, excludeId: string): Promise<ExistingRes[]> {
    const { data, error } = await this.sb
      .from("reservations")
      .select(RES_COLS)
      .eq("org_id", this.org)
      .eq("mail_managed", true)
      .eq("status", "confirmed")
      .eq("room_type", room)
      .neq("id", excludeId)
      .lt("checkin_date", checkout)
      .gt("checkout_date", checkin);
    if (error) throw error;
    return (data ?? []) as ExistingRes[];
  }

  async getRules(): Promise<Rule[]> {
    const { data, error } = await this.sb.from("mail_rules").select("kind,pattern,value").eq("org_id", this.org);
    if (error) throw error;
    return (data ?? []) as Rule[];
  }

  async getPlans(): Promise<PlanMaster[]> {
    const { data, error } = await this.sb.from("reservation_plans").select("id,name").eq("org_id", this.org);
    if (error) throw error;
    return (data ?? []) as PlanMaster[];
  }

  async insertReservation(row: Record<string, unknown>): Promise<boolean> {
    const { error } = await this.sb.from("reservations").insert(row);
    if (!error) return true;
    if (error.code === "23505") return false; // 同じ予約が先に登録されていた
    throw error;
  }

  async updateReservation(id: string, patch: Record<string, unknown>, guard: { mailSentAt: string | null }): Promise<boolean> {
    let q = this.sb.from("reservations").update(patch).eq("org_id", this.org).eq("id", id);
    q = guard.mailSentAt === null ? q.is("mail_sent_at", null) : q.eq("mail_sent_at", guard.mailSentAt);
    const { data, error } = await q.select("id");
    if (error) throw error;
    return (data?.length ?? 0) > 0;
  }

  async addHistory(reservationId: string, kind: string, summary: string, gmailId: string): Promise<void> {
    const { error } = await this.sb
      .from("reservation_history")
      .insert({ org_id: this.org, reservation_id: reservationId, kind, summary, mail_message_id: gmailId });
    if (error) throw error;
  }

  // ---- キャンセル通知（cancelNotice.ts から使う）----

  /** ingest が「キャンセルを反映した」直後に呼ぶ。失敗しても取り込み自体は成功扱い（毎日の定期処理が取りこぼしを救済する） */
  async afterCancel(reservationId: string): Promise<void> {
    await notifyCancellation(this, reservationId);
  }

  async hasNotified(reservationId: string): Promise<boolean> {
    const { data, error } = await this.sb
      .from("reservation_history")
      .select("id")
      .eq("org_id", this.org)
      .eq("reservation_id", reservationId)
      .eq("kind", "notified")
      .limit(1);
    if (error) throw error;
    return (data?.length ?? 0) > 0;
  }

  async markNotified(reservationId: string, summary: string): Promise<void> {
    const { error } = await this.sb
      .from("reservation_history")
      .insert({ org_id: this.org, reservation_id: reservationId, kind: "notified", summary });
    if (error) throw error;
  }

  async getReservationForNotice(id: string): Promise<CancelledRes | null> {
    const { data, error } = await this.sb
      .from("reservations")
      .select("id,status,checkin_date,checkout_date,room_type,ext_site")
      .eq("org_id", this.org)
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    return (data as CancelledRes | null) ?? null;
  }

  async getConfirmedOverlapping(from: string, to: string, excludeId: string): Promise<ResRange[]> {
    const { data, error } = await this.sb
      .from("reservations")
      .select("id,checkin_date,checkout_date")
      .eq("org_id", this.org)
      .eq("status", "confirmed")
      .neq("id", excludeId)
      .lte("checkin_date", to)
      .gte("checkout_date", from);
    if (error) throw error;
    return (data ?? []) as ResRange[];
  }

  async getTemplates(): Promise<Template[]> {
    const { data, error } = await this.sb.from("shift_templates").select("name,timing,start_time,end_time").eq("org_id", this.org);
    if (error) throw error;
    return (data ?? []).map((t) => ({
      name: String(t.name),
      timings: (t.timing ? String(t.timing).split(",").filter(Boolean) : ["checkin"]) as string[],
      start_time: String(t.start_time ?? ""),
      end_time: String(t.end_time ?? ""),
    }));
  }

  async getEventsBetween(from: string, to: string): Promise<EventRow[]> {
    const { data, error } = await this.sb
      .from("schedule_events")
      .select("id,date,title,start_time,end_time,assignee_ids")
      .eq("org_id", this.org)
      .gte("date", from)
      .lte("date", to);
    if (error) throw error;
    return (data ?? []).map((e) => ({
      id: String(e.id),
      date: String(e.date),
      title: String(e.title),
      start_time: String(e.start_time ?? ""),
      end_time: String(e.end_time ?? ""),
      assignee_ids: Array.isArray(e.assignee_ids) ? (e.assignee_ids as string[]) : [],
    }));
  }

  async getPendingRequestsBetween(from: string, to: string): Promise<ReqRow[]> {
    const { data, error } = await this.sb
      .from("app_requests")
      .select("id,date,title,start_time,end_time,to_user_id")
      .eq("org_id", this.org)
      .eq("status", "pending")
      .gte("date", from)
      .lte("date", to);
    if (error) throw error;
    return (data ?? []).filter((r) => r.to_user_id).map((r) => ({
      id: String(r.id),
      date: String(r.date),
      title: String(r.title),
      start_time: String(r.start_time ?? ""),
      end_time: String(r.end_time ?? ""),
      to_user_id: String(r.to_user_id),
    }));
  }

  async insertNotices(reservationId: string, rows: NoticeCandidate[]): Promise<NoticeRow[]> {
    const payload = rows.map((c) => ({
      org_id: this.org,
      reservation_id: reservationId,
      user_id: c.userId,
      event_id: c.eventId,
      request_id: c.requestId,
      shift_date: c.date,
      shift_title: c.title,
      start_time: c.start,
      end_time: c.end,
    }));
    // すでにある通知は無視する（二重に通知しない）
    const { data, error } = await this.sb
      .from("shift_cancel_notices")
      .upsert(payload, { onConflict: "org_id,reservation_id,user_id,shift_date,shift_title,start_time", ignoreDuplicates: true })
      .select("id,user_id,shift_date,shift_title,start_time,end_time");
    if (error) throw error;
    return (data ?? []) as NoticeRow[];
  }

  async getOwnerIds(): Promise<string[]> {
    const { data, error } = await this.sb.from("profiles").select("id").eq("org_id", this.org).eq("role", "owner");
    if (error) throw error;
    return (data ?? []).map((p) => String(p.id));
  }

  async getNames(ids: string[]): Promise<Record<string, string>> {
    if (ids.length === 0) return {};
    const { data, error } = await this.sb.from("profiles").select("id,name").in("id", ids);
    if (error) throw error;
    return Object.fromEntries((data ?? []).map((p) => [String(p.id), String(p.name)]));
  }

  async getDueUnacked(fromDate: string, toDate: string): Promise<NoticeRow[]> {
    const { data, error } = await this.sb
      .from("shift_cancel_notices")
      .select("id,user_id,shift_date,shift_title,start_time,end_time")
      .eq("org_id", this.org)
      .is("acked_at", null)
      .is("admin_reminded_at", null)
      .gte("shift_date", fromDate)
      .lte("shift_date", toDate);
    if (error) throw error;
    return (data ?? []) as NoticeRow[];
  }

  async markReminded(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const { error } = await this.sb
      .from("shift_cancel_notices")
      .update({ admin_reminded_at: new Date().toISOString() })
      .eq("org_id", this.org)
      .in("id", ids);
    if (error) throw error;
  }

  async getRecentCancelledIds(sinceIso: string): Promise<string[]> {
    // 「新規通知より先に届いたキャンセル」（未登録の予約）は対象外
    const { data, error } = await this.sb
      .from("reservations")
      .select("id")
      .eq("org_id", this.org)
      .eq("mail_managed", true)
      .eq("status", "cancelled")
      .gte("cancelled_at", sinceIso)
      .or("review_reason.is.null,review_reason.not.like.新規予約の通知より先に%");
    if (error) throw error;
    return (data ?? []).map((r) => String(r.id));
  }

  /** 既存のプッシュ通知用 Edge Function（send-push）経由で送る。通知に失敗しても処理は止めない */
  async push(userIds: string[], title: string, body: string): Promise<void> {
    if (userIds.length === 0) return;
    const base = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
    if (!base) return;
    const anon = process.env.VITE_SUPABASE_ANON_KEY; // 公開キー（ブラウザにも配っているもの）
    try {
      await fetch(`${base}/functions/v1/send-push`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(anon ? { apikey: anon, Authorization: `Bearer ${anon}` } : {}),
        },
        body: JSON.stringify({ userIds, title, body, url: "/" }),
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      /* 通知の失敗はアプリの画面（承認待ちの表示）で補えるので握りつぶす */
    }
  }
}
