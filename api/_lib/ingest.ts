// メール1通を受け取り、検証→解析→判定→反映→履歴記録までを行う。
// DBへのアクセスは Db インターフェース越しに行う（本番は db.ts、テストはメモリ上の偽物）。
import { decide, mapRoom, type Decision, type ExistingRes, type PlanMaster, type Rule } from "./decide.js";
import { NEPPAN_SENDER, norm, parseMail, senderAddress, type ParsedMail } from "./parse.js";

export interface Settings {
  mode: "off" | "dryrun" | "on";
  start_at: string | null;
  test_booking_nos: string[];
  sync_requested_at: string | null;
}

export interface LogRow {
  gmail_message_id: string;
  kind?: string | null;
  result: string;
  ext_site?: string | null;
  ext_booking_no?: string | null;
  reservation_id?: string | null;
  mail_sent_at?: string | null;
  detail?: string | null;
  meta?: Record<string, unknown> | null;
  parsed?: Record<string, unknown> | null;
  raw_body?: string | null;
  resolved?: boolean;
  updated_at?: string;
}

export interface Db {
  getSettings(): Promise<Settings>;
  getLogs(ids: string[]): Promise<LogRow[]>;
  /**
   * 処理中の印を付ける。新規、または前回エラー／ドライランだった場合は true。
   * すでに処理済み・他で処理中なら false。reprocess=true のときは要確認・エラーの履歴も取り直せる。
   */
  claimLog(id: string, reprocess: boolean): Promise<boolean>;
  saveLog(row: LogRow): Promise<void>;
  findByKey(site: string, no: string): Promise<ExistingRes | null>;
  getReservation(id: string): Promise<ExistingRes | null>;
  findManualCandidates(room: string, checkin: string, checkout: string): Promise<ExistingRes[]>;
  findOverlaps(room: string, checkin: string, checkout: string, excludeId: string): Promise<ExistingRes[]>;
  getRules(): Promise<Rule[]>;
  getPlans(): Promise<PlanMaster[]>;
  orgId(): string;
  /** 追加。予約サイト+予約番号がすでにあれば false */
  insertReservation(row: Record<string, unknown>): Promise<boolean>;
  /** 更新。guard が指定されていて現在の mail_sent_at と違えば（別の処理が先に更新した）false */
  updateReservation(id: string, patch: Record<string, unknown>, guard: { mailSentAt: string | null }): Promise<boolean>;
  addHistory(reservationId: string, kind: string, summary: string, gmailId: string): Promise<void>;
  /** キャンセルを反映した直後に呼ぶ（スタッフ・管理者への通知）。失敗しても取り込みは成功扱い */
  afterCancel?(reservationId: string): Promise<void>;
}

export interface MailMessage {
  id: string; // GmailのメッセージID
  from: string;
  subject: string;
  body: string;
  receivedAt?: string; // Gmailが記録した受信日時（ISO）
  authResults?: string; // Authentication-Results ヘッダー
}

export interface IngestOptions {
  /** 管理者が画面から再処理する場合（モード・取り込み開始日時の確認を省く） */
  reprocess?: boolean;
  /** 別の予約として登録する */
  force?: boolean;
  /** 手入力の予約に紐付ける（その予約のID） */
  linkTo?: string;
}

export interface IngestResult {
  result: string;
  detail: string;
}

const MAX_BODY = 100_000;

/** メール認証の結果を確認する。ヘッダーがなければ判定不能として通す */
export function checkAuthResults(h: string | undefined): { ok: boolean; note: string } {
  if (!h) return { ok: true, note: "認証結果なし" };
  const t = h.toLowerCase();
  if (/dmarc=fail|dkim=fail|spf=fail/.test(t)) return { ok: false, note: "メール認証に失敗" };
  const dkimOk = /dkim=pass[^;]*neppan\.net/.test(t);
  if (/dmarc=pass/.test(t) || dkimOk) return { ok: true, note: "認証OK" };
  return { ok: false, note: "送信元の認証を確認できません" };
}

export function effectiveMode(s: Settings): "off" | "dryrun" | "on" {
  // 取り込み開始日時が決まるまでは、本番登録せず確認だけ（ドライラン）にする
  if (s.mode === "on" && !s.start_at) return "dryrun";
  return s.mode;
}

const short = (e: unknown) => String((e as { message?: unknown })?.message ?? e).slice(0, 200);

export async function ingestMessage(db: Db, msg: MailMessage, opts: IngestOptions = {}): Promise<IngestResult> {
  const settings = await db.getSettings();
  const mode = opts.reprocess ? "on" : effectiveMode(settings);
  if (mode === "off") return { result: "skipped", detail: "自動同期はOFFです" };

  const base: LogRow = { gmail_message_id: msg.id, result: "processing" };
  const finish = async (row: Partial<LogRow>): Promise<IngestResult> => {
    await db.saveLog({ ...base, ...row, resolved: row.result === "review" ? false : row.resolved ?? false } as LogRow);
    return { result: String(row.result), detail: row.detail ?? "" };
  };

  // ---- 検証（送信元・認証・大きさ）----
  if (msg.body.length > MAX_BODY) {
    return finish({ result: "skipped", detail: "本文が大きすぎます" });
  }
  if (!(await db.claimLog(msg.id, !!opts.reprocess))) {
    return { result: "duplicate", detail: "処理済みのメールです" };
  }
  try {
    if (!opts.reprocess) {
      if (senderAddress(msg.from) !== NEPPAN_SENDER) {
        return await finish({ result: "skipped", detail: "送信元がねっぱん！の通知アドレスではありません" });
      }
      const auth = checkAuthResults(msg.authResults);
      if (!auth.ok) return await finish({ result: "skipped", detail: auth.note });
    }

    const parsed = parseMail({ from: msg.from, subject: msg.subject, body: msg.body });
    if (!parsed) return await finish({ result: "skipped", detail: "ねっぱん！の予約通知ではありません" });

    const sentAt = parsed.sentAt ?? msg.receivedAt ?? null;
    const common: Partial<LogRow> = {
      kind: parsed.kind,
      ext_site: parsed.site,
      ext_booking_no: parsed.bookingNo,
      mail_sent_at: sentAt,
    };

    // 取り込み開始日時より前のメールは本番登録しない（ドライランでは解析結果だけ確認できる）
    const beforeStart = !!settings.start_at && !!sentAt && Date.parse(sentAt) < Date.parse(settings.start_at);
    if (mode === "on" && !opts.reprocess && beforeStart) {
      return await finish({ ...common, result: "skipped", detail: "取り込み開始日時より前のメールです" });
    }

    const keep = { subject: msg.subject, from: msg.from, receivedAt: msg.receivedAt ?? null };

    let decision = await decideFor(db, settings, parsed, opts);

    if (mode === "dryrun") {
      return await finish({
        ...common,
        result: "dryrun",
        detail: `[ドライラン${beforeStart ? "・開始日時より前" : ""}] ${describe(decision)}`,
        parsed: toParsedJson(parsed),
        meta: { ...keep, would: decision.type },
      });
    }

    // ---- 反映（競合したら1回だけ読み直してやり直す）----
    let applied: { reservationId: string | null } | null = null;
    for (let attempt = 0; attempt < 2 && !applied; attempt++) {
      applied = await apply(db, decision, parsed, msg.id, opts);
      if (!applied) decision = await decideFor(db, settings, parsed, opts);
    }
    if (!applied) throw new Error("同時に更新されたため反映できませんでした（再試行されます）");

    const isReview = decision.result === "review";
    return await finish({
      ...common,
      result: decision.result,
      reservation_id: applied.reservationId,
      detail: decision.detail,
      meta: isReview ? { ...keep, ...(decision.type === "review" ? decision.meta : {}) } : null,
      parsed: isReview ? toParsedJson(parsed) : null,
      raw_body: isReview ? msg.body : null,
    });
  } catch (e) {
    // 失敗は「エラー」として残す（処理済みにしないので、次回また再試行される）
    await db.saveLog({
      ...base,
      result: "error",
      detail: short(e),
      raw_body: msg.body,
      meta: { subject: msg.subject, from: msg.from, receivedAt: msg.receivedAt ?? null },
    });
    throw e;
  }
}

async function decideFor(db: Db, settings: Settings, p: ParsedMail, opts: IngestOptions): Promise<Decision> {
  const orgId = db.orgId();
  const [rules, plans] = await Promise.all([db.getRules(), db.getPlans()]);
  let existing: ExistingRes | null = null;
  if (opts.linkTo) existing = await db.getReservation(opts.linkTo);
  else if (p.site && p.bookingNo) existing = await db.findByKey(p.site, p.bookingNo);

  let manualCandidates: ExistingRes[] = [];
  let overlaps: ExistingRes[] = [];
  const roomHint = p.roomTypeRaw ? mapRoom(p.roomTypeRaw, rules) : null;
  if (!existing && roomHint && p.checkinDate && p.checkoutDate) {
    manualCandidates = await db.findManualCandidates(roomHint, p.checkinDate, p.checkoutDate);
    overlaps = await db.findOverlaps(roomHint, p.checkinDate, p.checkoutDate, `mail:${p.site}:${p.bookingNo}`);
  }
  const d = decide(
    p,
    { existing, manualCandidates, overlaps, rules, plans, testNos: settings.test_booking_nos, force: opts.force },
    orgId
  );
  // 紐付け指定のときは予約サイト・番号も一緒に書き込む
  if (opts.linkTo && (d.type === "link" || d.type === "cancel")) {
    d.patch = { ...d.patch, ext_site: p.site, ext_booking_no: p.bookingNo };
  }
  return d;
}

async function apply(
  db: Db,
  d: Decision,
  p: ParsedMail,
  gmailId: string,
  opts: IngestOptions
): Promise<{ reservationId: string | null } | null> {
  switch (d.type) {
    case "create": {
      const ok = await db.insertReservation(d.row);
      if (!ok) return null; // 別の処理が先に登録した → 読み直して再判定
      await db.addHistory(String(d.row.id), d.result === "cancelled_early" ? "cancelled" : "created", d.history, gmailId);
      return { reservationId: String(d.row.id) };
    }
    case "cancel":
    case "flag":
    case "link": {
      const cur = opts.linkTo ? await db.getReservation(opts.linkTo) : await db.findByKey(p.site!, p.bookingNo!);
      if (!cur || cur.id !== d.id) return null;
      const ok = await db.updateReservation(d.id, d.patch, { mailSentAt: cur.mail_sent_at });
      if (!ok) return null;
      await db.addHistory(d.id, d.type === "cancel" ? "cancelled" : "review", d.history, gmailId);
      if (d.type === "cancel") {
        try {
          await db.afterCancel?.(d.id);
        } catch {
          /* 通知に失敗しても取り込みは成功。毎日の定期処理が取りこぼしを通知する */
        }
      }
      return { reservationId: d.id };
    }
    case "noop":
      return { reservationId: null };
    case "review":
      return { reservationId: null };
  }
}

function describe(d: Decision): string {
  switch (d.type) {
    case "create":
      return d.result === "cancelled_early" ? "未登録のキャンセルを記録する予定" : "新規登録する予定";
    case "cancel":
      return "キャンセルを反映する予定";
    case "link":
      return "手入力の予約に紐付ける予定";
    case "flag":
      return `要確認にする予定（${d.detail}）`;
    case "noop":
      return `何もしない（${d.detail}）`;
    case "review":
      return `要確認（${d.detail}）`;
  }
}

function toParsedJson(p: ParsedMail): Record<string, unknown> {
  return { ...p, note: norm(p.note) };
}
