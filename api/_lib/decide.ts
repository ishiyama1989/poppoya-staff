// 解析したメールを「どう反映するか」を決める純粋な関数（DBには触れない）。
// 既存の予約の状態と照らして、作成・キャンセル・何もしない・要確認のどれかを返す。
import { normSite, type ParsedMail } from "./parse.js";

export interface Rule {
  kind: "source" | "room" | "plan";
  pattern: string;
  value: string;
}
export interface PlanMaster {
  id: string;
  name: string;
}

/** DBの予約行のうち判定に使う部分 */
export interface ExistingRes {
  id: string;
  status: string;
  mail_managed: boolean;
  mail_sent_at: string | null;
  checkin_date: string;
  checkout_date: string;
  room_type: string;
  adults: number;
  children: number;
  infants: number;
  children_total: number | null;
  guest_name?: string;
}

export interface DecideContext {
  existing: ExistingRes | null; // 予約サイト+予約番号が一致する予約
  manualCandidates: ExistingRes[]; // 同じ部屋・重なる期間の手入力予約（重複の可能性）
  overlaps: ExistingRes[]; // 同じ部屋・重なる期間の別のメール連携予約
  rules: Rule[];
  plans: PlanMaster[];
  testNos: string[];
  /** 管理者が「別の予約として登録する」を選んだ場合 */
  force?: boolean;
}

// ---- 変換ルール ----

// 確認済みの予約サイト表記（正規化後の文字列で比較）
const KNOWN_SITES: Record<string, string> = {
  [normSite("楽天トラベル")]: "rakuten",
  [normSite("じゃらんnet(通常予約（非会員）)")]: "jalan",
  [normSite("じゃらんnet(自社予約・通常予約（非会員）)")]: "own_site",
};

export function mapSource(site: string, rules: Rule[]): string | null {
  for (const r of rules) {
    if (r.kind === "source" && site.includes(normSite(r.pattern))) return r.value;
  }
  return KNOWN_SITES[site] ?? null;
}

const ROOM_TRAIN = "トレインルーム";

export function mapRoom(raw: string, rules: Rule[]): string | null {
  const key = raw.normalize("NFKC").replace(/\s+/g, "").toUpperCase();
  if (!key) return null;
  for (const r of rules) {
    if (r.kind === "room" && key.includes(r.pattern.normalize("NFKC").replace(/\s+/g, "").toUpperCase()))
      return r.value;
  }
  if (key === "TRAINROOM") return ROOM_TRAIN;
  return null; // レトロルームの正式表記は未確認。推測せず要確認にする
}

/** プラン名から素泊まり／朝食付きを判定。夕食など他の条件が混ざる・未知のものは null */
export function classifyPlan(raw: string, rules: Rule[]): string | null {
  const t = raw.normalize("NFKC");
  for (const r of rules) {
    if (r.kind === "plan" && t.includes(r.pattern.normalize("NFKC"))) return r.value;
  }
  const sudomari = /素泊/.test(t);
  const breakfast = /朝食付|朝食つき/.test(t);
  const otherMeal = /夕食|夕朝|2食|二食|ディナー|昼食|食事付|ハーフボード|1泊2食/.test(t);
  if (otherMeal) return null;
  if (sudomari && !breakfast) return "素泊まり";
  if (breakfast && !sudomari) return "朝食付き";
  return null;
}

type Pay = { method: "onsite" | "prepaid" | null; known: boolean };
export function mapPayment(raw: string): Pay {
  const t = raw.normalize("NFKC").replace(/\s+/g, "");
  if (t === "") return { method: null, known: false };
  if (t === "事前決済") return { method: "prepaid", known: true };
  if (t === "現地決済" || t === "現地払い" || t === "現地精算") return { method: "onsite", known: true };
  return { method: null, known: false }; // 未確認の書き方は推測しない
}

// ---- 判定 ----

export type Result =
  | "created"
  | "cancelled"
  | "cancelled_early"
  | "duplicate"
  | "stale"
  | "test"
  | "review"
  | "skipped";

export type Decision =
  | { type: "create"; row: Record<string, unknown>; result: Result; detail: string; history: string }
  | { type: "cancel"; id: string; patch: Record<string, unknown>; result: Result; detail: string; history: string }
  | { type: "flag"; id: string; patch: Record<string, unknown>; result: Result; detail: string; history: string }
  | { type: "link"; id: string; patch: Record<string, unknown>; result: Result; detail: string; history: string }
  | { type: "noop"; result: Result; detail: string }
  | { type: "review"; result: Result; detail: string; meta?: Record<string, unknown> };

const sameMoment = (a: string | null, b: string) => a !== null && Date.parse(a) === Date.parse(b);

function sameContent(e: ExistingRes, p: ParsedMail, room: string | null): boolean {
  const kids = p.children ?? 0;
  const existingKids = e.children_total ?? e.children + e.infants;
  return (
    e.checkin_date === p.checkinDate &&
    e.checkout_date === p.checkoutDate &&
    (room === null || e.room_type === room) &&
    e.adults === p.adults &&
    existingKids === kids
  );
}

function buildRow(p: ParsedMail, room: string, cx: DecideContext, status: "confirmed" | "cancelled", orgId: string): Record<string, unknown> {
  const sourceMapped = mapSource(p.site!, cx.rules);
  const planName = classifyPlan(p.planRaw, cx.rules);
  const plan = planName ? cx.plans.find((x) => x.name === planName) : undefined;
  const pay = mapPayment(p.paymentRaw);
  const kids = p.children ?? 0;

  const unconfirmed = ["pastStayCount", "address", "paymentAmount"];
  if (!pay.known) unconfirmed.push("paymentMethod");
  if (kids > 0) unconfirmed.push("childrenBreakdown");
  if (!planName || !plan) unconfirmed.push("plan");
  if (!p.checkinTime) unconfirmed.push("checkinTime");

  const reviewReasons: string[] = [];
  if (!sourceMapped) reviewReasons.push(`予約元「${p.site}」の変換ルールが未登録です`);
  if (cx.overlaps.length > 0) reviewReasons.push("同じ部屋・期間に別の予約があります（重複の可能性）");
  const notes: string[] = [];
  if (p.paymentRaw && !pay.known) notes.push(`決済方法（メール原文）: ${p.paymentRaw}`);

  return {
    id: `mail:${p.site}:${p.bookingNo}`,
    org_id: orgId,
    neppan_booking_id: `mail:${p.site}:${p.bookingNo}`,
    source: sourceMapped ?? "other",
    checkin_date: p.checkinDate,
    checkout_date: p.checkoutDate,
    checkin_time: p.checkinTime ?? "16:00",
    room_type: room,
    guest_name: p.guestName,
    guest_kana: p.guestKana || null,
    address: "",
    adults: p.adults ?? 0,
    children: 0, // 就学児・幼児の内訳は未確認。0と決めつけず children_total に合計を持つ
    infants: 0,
    children_total: kids > 0 ? kids : null,
    past_stay_count: 0, // 未確認（unconfirmed に pastStayCount を入れて区別する）
    note: "",
    status,
    payment_method: pay.method,
    payment_amount: null, // メールの合計金額を現地支払額と決めつけない
    plan_id: plan?.id ?? null,
    plan_name: p.planRaw || null,
    total_amount: p.totalAmount,
    mail_note: [p.note, ...notes].filter(Boolean).join("\n") || null,
    mail_managed: true,
    ext_site: p.site,
    ext_booking_no: p.bookingNo,
    unconfirmed,
    needs_review: reviewReasons.length > 0,
    review_reason: reviewReasons.join(" / ") || null,
    mail_sent_at: p.sentAt,
    cancelled_at: status === "cancelled" ? p.sentAt : null,
    synced_at: new Date().toISOString(),
  };
}

export function decide(p: ParsedMail, cx: DecideContext, orgId: string): Decision {
  // 開発テスト用の予約番号は本番の予約として登録しない
  if (p.bookingNo && cx.testNos.includes(p.bookingNo)) {
    return { type: "noop", result: "test", detail: "開発テスト用の予約番号のため登録しません" };
  }

  if (p.kind === "change") {
    return { type: "review", result: "review", detail: "予約変更の通知です（自動反映は未対応のため要確認）" };
  }
  if (p.kind === "unknown") {
    return { type: "review", result: "review", detail: "未確認の種類の通知です" };
  }
  if (p.issues.length > 0) {
    return { type: "review", result: "review", detail: `解析で問題がありました: ${p.issues.join(" / ")}` };
  }
  if (!p.sentAt) {
    return { type: "review", result: "review", detail: "本文の送信日時を読み取れません" };
  }

  const e = cx.existing;
  const room = mapRoom(p.roomTypeRaw, cx.rules);

  // ---------- キャンセル通知 ----------
  if (p.kind === "cancel") {
    if (e) {
      if (e.status === "cancelled" && (e.mail_sent_at === null || Date.parse(p.sentAt) >= Date.parse(e.mail_sent_at))) {
        return { type: "noop", result: "duplicate", detail: "すでにキャンセル済みです" };
      }
      if (e.mail_sent_at && Date.parse(p.sentAt) < Date.parse(e.mail_sent_at)) {
        return { type: "noop", result: "stale", detail: "より新しい通知を反映済みのため、古いキャンセル通知は反映しません" };
      }
      return {
        type: "cancel",
        id: e.id,
        patch: { status: "cancelled", cancelled_at: p.sentAt, mail_sent_at: p.sentAt, synced_at: new Date().toISOString() },
        result: "cancelled",
        detail: "キャンセルを反映しました",
        history: "キャンセル通知を受信し、予約をキャンセル状態にしました",
      };
    }
    // 未登録のキャンセル
    if (cx.manualCandidates.length > 0 && !cx.force) {
      return {
        type: "review",
        result: "review",
        detail: "キャンセル通知ですが予約が未登録です。手入力の予約と同じものか確認してください",
        meta: { candidateIds: cx.manualCandidates.map((c) => c.id) },
      };
    }
    if (!room) {
      return { type: "review", result: "review", detail: `未登録のキャンセル通知です（部屋タイプ「${p.roomTypeRaw}」が未確認）` };
    }
    // 先にキャンセルが届いた場合も記録しておき、あとから古い新規通知が来ても復活させない
    const row = buildRow(p, room, cx, "cancelled", orgId);
    row.needs_review = true;
    row.review_reason = "新規予約の通知より先にキャンセル通知を受信しました（未登録の予約のキャンセル）";
    return {
      type: "create",
      row,
      result: "cancelled_early",
      detail: "未登録の予約のキャンセルを記録しました（要確認）",
      history: "新規通知より先にキャンセル通知を受信し、キャンセル状態で記録しました",
    };
  }

  // ---------- 新規予約通知 ----------
  if (e) {
    // 手入力の予約に予約番号を紐付けた場合は、空欄を補うだけ（上書きしない）
    if (!e.mail_managed && e.mail_sent_at === null) {
      return {
        type: "link",
        id: e.id,
        patch: linkPatch(p, room, cx),
        result: "created",
        detail: "手入力の予約にメールの情報を紐付けました",
        history: "予約メールの情報を手入力の予約に紐付けました（スタッフ入力は上書きしていません）",
      };
    }
    if (e.mail_sent_at && Date.parse(p.sentAt) < Date.parse(e.mail_sent_at)) {
      return { type: "noop", result: "stale", detail: "より新しい通知を反映済みのため、古い通知は反映しません" };
    }
    if (e.status === "cancelled") {
      // キャンセル通知より後に新規通知が届いた（再予約の可能性）。勝手に復活させない
      if (e.mail_sent_at && Date.parse(p.sentAt) === Date.parse(e.mail_sent_at)) {
        return { type: "noop", result: "stale", detail: "キャンセル済みの予約です" };
      }
      return {
        type: "flag",
        id: e.id,
        patch: { needs_review: true, review_reason: "キャンセル済みの予約番号で新規通知を受信しました（再予約の可能性。自動では復活しません）" },
        result: "review",
        detail: "キャンセル済みの予約番号で新規通知を受信しました",
        history: "キャンセル後に同じ予約番号の新規通知を受信（復活せず要確認）",
      };
    }
    if (sameMoment(e.mail_sent_at, p.sentAt) && sameContent(e, p, room)) {
      return { type: "noop", result: "duplicate", detail: "同じ通知を反映済みです" };
    }
    if (sameContent(e, p, room)) {
      return { type: "noop", result: "duplicate", detail: "同じ内容の通知を反映済みです" };
    }
    // 内容が違う（変更の可能性・同時刻で矛盾）→ 自動更新せず要確認
    return {
      type: "flag",
      id: e.id,
      patch: { needs_review: true, review_reason: "同じ予約番号で内容の異なる通知を受信しました（変更の可能性）" },
      result: "review",
      detail: "同じ予約番号で内容の異なる通知を受信しました",
      history: "同じ予約番号で内容の異なる新規通知を受信（自動更新せず要確認）",
    };
  }

  // 未登録 → 新規作成。必須情報（部屋）が確定できなければ作らない
  if (!room) {
    return { type: "review", result: "review", detail: `部屋タイプ「${p.roomTypeRaw}」が未確認です。変換ルールを追加して再処理してください` };
  }
  if ((p.roomCount ?? 1) !== 1) {
    return { type: "review", result: "review", detail: `複数部屋の予約です（${p.roomCount}室）。手入力で登録してください` };
  }
  if (cx.manualCandidates.length > 0 && !cx.force) {
    return {
      type: "review",
      result: "review",
      detail: "手入力で登録済みの予約と重複している可能性があります",
      meta: { candidateIds: cx.manualCandidates.map((c) => c.id) },
    };
  }
  return {
    type: "create",
    row: buildRow(p, room, cx, "confirmed", orgId),
    result: "created",
    detail: "新規予約を登録しました",
    history: "予約メールから新規登録しました",
  };
}

/** 手入力の予約に紐付けるときの更新内容。スタッフが入力した項目は含めない */
function linkPatch(p: ParsedMail, room: string | null, cx: DecideContext): Record<string, unknown> {
  const row = buildRow(p, room ?? "", cx, "confirmed", "");
  return {
    ext_site: p.site,
    ext_booking_no: p.bookingNo,
    plan_name: row.plan_name,
    total_amount: row.total_amount,
    mail_note: row.mail_note,
    guest_kana: row.guest_kana,
    mail_sent_at: p.sentAt,
    synced_at: new Date().toISOString(),
  };
}
