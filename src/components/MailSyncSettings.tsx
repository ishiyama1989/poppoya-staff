import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { getReservationPlans, getReservations, upsertReservation } from "../store";
import { RESERVATION_SOURCE_LABEL, ROOM_TYPES } from "../types";

// 管理者（オーナー）だけが使う「予約メール連携」の設定・状況画面。
// ねっぱん！の予約通知メール → GAS → API → 予約 の自動連携を、ここで ON/OFF し、状況を確認する。
// 予約の書き込み自体はサーバー側（api/reservation-sync）が行い、この画面は設定と確認だけを行う。

type Mode = "off" | "dryrun" | "on";

interface Settings {
  org_id: string;
  mode: Mode;
  start_at: string | null;
  test_booking_nos: string[];
  sync_requested_at: string | null;
  last_attempt_at: string | null;
  last_success_at: string | null;
  last_status: string | null;
  last_message: string | null;
}

interface LogRow {
  id: string;
  gmail_message_id: string;
  kind: string | null;
  result: string;
  ext_site: string | null;
  ext_booking_no: string | null;
  reservation_id: string | null;
  mail_sent_at: string | null;
  detail: string | null;
  meta: { candidateIds?: string[] } | null;
  resolved: boolean;
  created_at: string;
}

interface Rule {
  id: string;
  kind: "source" | "room" | "plan";
  pattern: string;
  value: string;
}

const MODE_LABEL: Record<Mode, string> = {
  off: "OFF（何も取り込まない）",
  dryrun: "ドライラン（解析結果の確認だけ。予約は作らない）",
  on: "ON（予約に自動登録する）",
};

const RESULT_LABEL: Record<string, string> = {
  created: "新規登録",
  cancelled: "キャンセル反映",
  cancelled_early: "未登録のキャンセルを記録",
  duplicate: "重複（スキップ）",
  stale: "古い通知（無視）",
  test: "テスト用（登録せず）",
  review: "要確認",
  error: "エラー",
  dryrun: "ドライラン",
  skipped: "対象外",
  processing: "処理中",
};

const KIND_LABEL: Record<string, string> = { new: "新規", cancel: "キャンセル", change: "変更", unknown: "不明" };
const RULE_KIND_LABEL: Record<Rule["kind"], string> = { source: "予約元", room: "部屋", plan: "プラン" };

const fmt = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })
    : "—";

// <input type="datetime-local"> 用（端末の時刻で表示する）
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function MailSyncSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [startInput, setStartInput] = useState("");
  const [, bump] = useState(0);
  const [now, setNow] = useState(() => Date.now()); // 「直近24時間」の基準（描画のたびに変わらないよう保持）

  const load = useCallback(async () => {
    setNow(Date.now());
    const s = await supabase.from("mail_import_settings").select("*").maybeSingle();
    if (s.error) {
      setError(
        s.error.message.includes("does not exist") || s.error.code === "42P01"
          ? "データベースの準備がまだです（予約メール連携用のSQLが未実行）。"
          : `読み込みに失敗しました: ${s.error.message}`
      );
      return;
    }
    setError("");
    if (s.data) {
      setSettings(s.data as Settings);
      setStartInput((cur) => cur || toLocalInput((s.data as Settings).start_at));
    }
    const l = await supabase
      .from("mail_import_log")
      .select("id,gmail_message_id,kind,result,ext_site,ext_booking_no,reservation_id,mail_sent_at,detail,meta,resolved,created_at")
      .order("created_at", { ascending: false })
      .limit(100);
    if (!l.error) setLogs((l.data ?? []) as LogRow[]);
    const r = await supabase.from("mail_rules").select("id,kind,pattern,value").order("created_at");
    if (!r.error) setRules((r.data ?? []) as Rule[]);
  }, []);

  useEffect(() => {
    // 初回読み込みと、画面を開いている間の定期更新
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  async function updateSettings(patch: Partial<Settings>) {
    if (!settings) return;
    setBusy(true);
    const { error: e } = await supabase
      .from("mail_import_settings")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("org_id", settings.org_id);
    setBusy(false);
    if (e) alert(`保存できませんでした: ${e.message}`);
    await load();
  }

  async function changeMode(mode: Mode) {
    if (!settings) return;
    if (mode === "on") {
      if (!settings.start_at) {
        return alert(
          "先に「取り込み開始日時」を設定してください。\n（設定するまでは、ONにしても本番登録されず、ドライラン扱いになります）"
        );
      }
      if (!confirm("自動同期をONにします。この日時以降に届いた予約メールが、予約として自動登録されます。よろしいですか？"))
        return;
    }
    await updateSettings({ mode });
  }

  async function reprocess(log: LogRow, action: "retry" | "link" | "force", candidateId?: string) {
    setBusy(true);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const res = await fetch("/api/reservation-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
        body: JSON.stringify({ op: "reprocess", logId: log.id, action, candidateId }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) alert(`再処理できませんでした: ${j.error ?? res.status}`);
      else alert(`再処理しました: ${RESULT_LABEL[j.result] ?? j.result}\n${j.detail ?? ""}`);
    } catch {
      alert("再処理できませんでした（通信エラー）");
    }
    setBusy(false);
    await load();
  }

  async function resolveLog(log: LogRow) {
    await supabase.from("mail_import_log").update({ resolved: true }).eq("id", log.id);
    await load();
  }

  if (error)
    return (
      <div className="settings-card">
        <h3>予約メール連携</h3>
        <p className="muted small">{error}</p>
      </div>
    );
  if (!settings)
    return (
      <div className="settings-card">
        <h3>予約メール連携</h3>
        <p className="muted small">読み込み中…</p>
      </div>
    );

  const since = now - 24 * 3600 * 1000;
  const recent = logs.filter((l) => Date.parse(l.created_at) >= since);
  const count = (...results: string[]) => recent.filter((l) => results.includes(l.result)).length;
  const reviewLogs = logs.filter((l) => (l.result === "review" || l.result === "error") && !l.resolved);
  const reviewReservations = getReservations().filter((r) => r.needsReview);
  const reservationById = new Map(getReservations().map((r) => [r.id, r]));
  const unsafeOn = settings.mode === "on" && !settings.start_at;

  return (
    <div className="settings-card">
      <h3>予約メール連携</h3>
      <p className="muted small" style={{ marginTop: 0 }}>
        ねっぱん！の予約通知メール（新規・キャンセル）を自動で読み取り、予約に反映します。
      </p>

      {/* 自動同期 ON/OFF */}
      <div className="mail-sync-block">
        <strong>自動同期</strong>
        <div className="mail-sync-modes">
          {(["off", "dryrun", "on"] as Mode[]).map((m) => (
            <label key={m} className="check-line">
              <input type="radio" name="mail-mode" checked={settings.mode === m} disabled={busy} onChange={() => changeMode(m)} />
              {MODE_LABEL[m]}
            </label>
          ))}
        </div>
        {unsafeOn && (
          <p className="small review-reason">取り込み開始日時が未設定のため、ドライランとして動作しています。</p>
        )}
        <label className="small">
          取り込み開始日時（これより前に届いたメールは本番登録しません）
          <div className="tpl-add">
            <input type="datetime-local" value={startInput} onChange={(e) => setStartInput(e.target.value)} />
            <button
              type="button"
              className="ghost mini"
              disabled={busy || !startInput}
              onClick={() => updateSettings({ start_at: new Date(startInput).toISOString() })}
            >
              設定
            </button>
          </div>
        </label>
      </div>

      {/* 状況 */}
      <div className="mail-sync-block">
        <strong>同期の状況</strong>
        <div className="small">
          最終同期の試行: {fmt(settings.last_attempt_at)} ／ 最終同期の成功: {fmt(settings.last_success_at)}
        </div>
        <div className="small">
          状況:{" "}
          {settings.mode === "off"
            ? "OFF"
            : settings.last_status === "error"
              ? `エラー（${settings.last_message ?? ""}）`
              : settings.last_status === "running"
                ? "同期中"
                : settings.last_status === "ok"
                  ? "正常"
                  : "まだ同期されていません"}
        </div>
        <div className="small">
          直近24時間: 新規登録 {count("created")}件 ／ 変更 0件（変更通知は未対応） ／ キャンセル{" "}
          {count("cancelled", "cancelled_early")}件 ／ エラー {count("error")}件 ／ 要確認 {count("review")}件
        </div>
        <div className="tpl-add">
          <button
            type="button"
            className="ghost mini"
            disabled={busy || settings.mode === "off"}
            onClick={() => updateSettings({ sync_requested_at: new Date().toISOString() })}
          >
            今すぐ同期
          </button>
          <button type="button" className="ghost mini" onClick={load}>
            表示を更新
          </button>
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          {settings.sync_requested_at
            ? "同期を依頼しました。GASが1分ごとに確認しており、次の確認で実行されます。"
            : "「今すぐ同期」は、GASが次に確認するタイミング（最大1分後）で実行されます。"}
        </p>
      </div>

      {/* 要確認 */}
      <div className="mail-sync-block">
        <strong>要確認（{reviewLogs.length + reviewReservations.length}件）</strong>
        {reviewLogs.length === 0 && reviewReservations.length === 0 && (
          <p className="muted small" style={{ margin: 0 }}>確認が必要なものはありません。</p>
        )}
        {reviewLogs.map((l) => (
          <div key={l.id} className="reservation-item">
            <div className="reservation-head">
              <span className={`tag ${l.result === "error" ? "warn" : "muted"}`}>{RESULT_LABEL[l.result]}</span>
              <span className="tag muted">{KIND_LABEL[l.kind ?? "unknown"]}</span>
              {l.ext_site && <span className="tag muted">{l.ext_site}</span>}
            </div>
            <div className="reservation-meta">
              {l.ext_booking_no ? `予約番号 ${l.ext_booking_no} ／ ` : ""}
              {fmt(l.mail_sent_at ?? l.created_at)}
            </div>
            <div className="event-note">{l.detail}</div>
            <div className="mail-actions">
              <button className="ghost mini" disabled={busy} onClick={() => reprocess(l, "retry")}>
                再処理
              </button>
              {(l.meta?.candidateIds ?? []).map((cid) => {
                const r = reservationById.get(cid);
                return (
                  <button
                    key={cid}
                    className="ghost mini"
                    disabled={busy}
                    onClick={() => {
                      if (confirm("この手入力の予約と同じ予約として紐付けます（入力済みの内容は上書きしません）。よろしいですか？"))
                        reprocess(l, "link", cid);
                    }}
                  >
                    紐付け: {r ? `${r.guestName || "ゲスト"} ${r.checkinDate.slice(5).replace("-", "/")}` : "手入力の予約"}
                  </button>
                );
              })}
              {(l.meta?.candidateIds ?? []).length > 0 && (
                <button
                  className="ghost mini"
                  disabled={busy}
                  onClick={() => {
                    if (confirm("別の予約として登録します。手入力の予約と二重になる場合があります。よろしいですか？"))
                      reprocess(l, "force");
                  }}
                >
                  別の予約として登録
                </button>
              )}
              <button className="ghost mini" onClick={() => resolveLog(l)}>確認済み</button>
            </div>
          </div>
        ))}
        {reviewReservations.map((r) => (
          <div key={r.id} className="reservation-item">
            <div className="reservation-head">
              <span className="tag warn">要確認の予約</span>
              <span className="tag muted">{r.roomType}</span>
            </div>
            <div className="reservation-meta">
              {r.guestName || "ゲスト"} ／ {r.checkinDate.replace(/-/g, "/")}〜{r.checkoutDate.replace(/-/g, "/")}
              {r.status === "cancelled" ? "（キャンセル）" : ""}
            </div>
            {r.reviewReason && <div className="event-note">{r.reviewReason}</div>}
            <div className="mail-actions">
              <button
                className="ghost mini"
                onClick={() => {
                  upsertReservation({ ...r, needsReview: false });
                  bump((n) => n + 1);
                }}
              >
                確認済みにする
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* 取り込み履歴 */}
      <div className="mail-sync-block">
        <strong>最近の取り込み履歴</strong>
        {logs.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>まだ取り込み履歴はありません。</p>
        ) : (
          <div className="mail-log">
            {logs.slice(0, 20).map((l) => (
              <div key={l.id} className="mail-log-row small">
                <span className="muted">{fmt(l.created_at)}</span>
                <span className={`tag ${l.result === "error" || l.result === "review" ? "warn" : "muted"}`}>
                  {RESULT_LABEL[l.result] ?? l.result}
                </span>
                <span>
                  {KIND_LABEL[l.kind ?? ""] ?? ""} {l.ext_booking_no ?? ""}
                </span>
                {l.detail && <span className="muted">{l.detail}</span>}
              </div>
            ))}
          </div>
        )}
      </div>

      <RuleEditor rules={rules} onChange={load} />

      <p className="muted small" style={{ marginBottom: 0 }}>
        開発テスト用の予約番号（{settings.test_booking_nos.join("、")}）は、本番の予約には登録されません。
      </p>
    </div>
  );
}

// 予約元・部屋・プランの変換ルール（メールに未確認の表記が来たときに管理者が追加する）
function RuleEditor({ rules, onChange }: { rules: Rule[]; onChange: () => void }) {
  const [kind, setKind] = useState<Rule["kind"]>("source");
  const [pattern, setPattern] = useState("");
  const [value, setValue] = useState("");
  const plans = getReservationPlans();

  const valueOptions: { value: string; label: string }[] =
    kind === "source"
      ? Object.entries(RESERVATION_SOURCE_LABEL)
          .filter(([k]) => k !== "manual" && k !== "neppan")
          .map(([k, v]) => ({ value: k, label: v }))
      : kind === "room"
        ? ROOM_TYPES.map((r) => ({ value: r, label: r }))
        : plans.map((p) => ({ value: p.name, label: p.name }));

  async function add() {
    if (!pattern.trim() || !value) return;
    const { data: me } = await supabase.auth.getUser();
    if (!me.user) return;
    const { data: prof } = await supabase.from("profiles").select("org_id").eq("id", me.user.id).maybeSingle();
    const { error } = await supabase
      .from("mail_rules")
      .insert({ org_id: prof?.org_id, kind, pattern: pattern.trim(), value });
    if (error) return alert(`追加できませんでした: ${error.message}`);
    setPattern("");
    onChange();
  }

  return (
    <div className="mail-sync-block">
      <strong>変換ルール</strong>
      <p className="muted small" style={{ margin: 0 }}>
        メールの表記に「文字」が含まれていたら、指定の値に変換します。未確認の部屋・予約元・プランが届いたときに追加し、要確認の「再処理」をしてください。
      </p>
      {rules.length > 0 && (
        <div className="tpl-chips">
          {rules.map((r) => (
            <span key={r.id} className="tpl-chip">
              <span className="tpl-insert" style={{ cursor: "default" }}>
                {RULE_KIND_LABEL[r.kind]}: 「{r.pattern}」→ {RESERVATION_SOURCE_LABEL[r.value] ?? r.value}
              </span>
              <button
                type="button"
                className="tpl-del"
                title="このルールを削除"
                onClick={async () => {
                  if (!confirm("このルールを削除しますか？（すでに登録された予約は変わりません）")) return;
                  await supabase.from("mail_rules").delete().eq("id", r.id);
                  onChange();
                }}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="mail-rule-add">
        <select
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as Rule["kind"]);
            setValue("");
          }}
        >
          {(Object.keys(RULE_KIND_LABEL) as Rule["kind"][]).map((k) => (
            <option key={k} value={k}>{RULE_KIND_LABEL[k]}</option>
          ))}
        </select>
        <input value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="メールの表記（例: RETRO）" />
        <select value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="">変換先を選ぶ</option>
          {valueOptions.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
        <button type="button" className="ghost mini" onClick={add} disabled={!pattern.trim() || !value}>
          ＋追加
        </button>
      </div>
    </div>
  );
}
