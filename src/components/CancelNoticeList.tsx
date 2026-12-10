import { useState } from "react";
import { ackCancelNotice, type CancelNotice } from "../lib/cancelNotices";

const fmtDate = (d: string) => d.replace(/-/g, "/");
const timeText = (n: CancelNotice) => (n.start ? `${n.start}〜${n.end}` : "");

// スタッフ用：自分宛てのキャンセルのお知らせ。「承認」を押すと承認済みになる
export function StaffCancelNotices({ notices, onChanged }: { notices: CancelNotice[]; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const pending = notices.filter((n) => !n.ackedAt);
  const done = notices.filter((n) => n.ackedAt).slice(-5).reverse();
  if (notices.length === 0) return null;

  async function ack(id: string) {
    setBusy(id);
    const ok = await ackCancelNotice(id);
    setBusy(null);
    if (!ok) alert("承認できませんでした。通信を確認して、もう一度お試しください");
    onChanged();
  }

  return (
    <div className="cancel-notices">
      <h3 className="req-section-title">キャンセルのお知らせ（承認待ち {pending.length}件）</h3>
      {pending.length === 0 ? (
        <p className="muted">承認待ちのお知らせはありません。</p>
      ) : (
        <div className="req-cards">
          {pending.map((n) => (
            <div key={n.id} className="req-card cancel-card">
              <div className="req-card-head">
                <span className="req-date">{fmtDate(n.shiftDate)}</span>
                <span className="tag warn">キャンセル</span>
              </div>
              <div className="req-card-title">{n.title}</div>
              {timeText(n) && <div className="req-card-meta">🕒 {timeText(n)}</div>}
              <div className="req-card-note">
                予約がキャンセルになったため、このシフトはなくなりました。内容を確認して「承認」を押してください。
                （カレンダーの予定の整理は管理者が行います）
              </div>
              <div className="req-card-actions">
                <button className="primary" disabled={busy === n.id} onClick={() => ack(n.id)}>
                  承認する
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {done.length > 0 && (
        <div className="req-history">
          {done.map((n) => (
            <div key={n.id} className="req-item">
              <span className="req-status approved">承認済み</span>
              <span className="req-text">
                {fmtDate(n.shiftDate)} ／ {n.title}（キャンセル）
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// 管理者用：誰がまだ承認していないか。前日になっても未承認なら、管理者へ再通知が届く
export function OwnerCancelNotices({ notices, names }: { notices: CancelNotice[]; names: Record<string, string> }) {
  if (notices.length === 0) return null;
  const unacked = notices.filter((n) => !n.ackedAt);
  const acked = notices.filter((n) => n.ackedAt).slice(-10).reverse();
  return (
    <div className="cancel-notices owner">
      <h3 className="req-section-title">シフトのキャンセル通知（未承認 {unacked.length}件）</h3>
      <p className="muted small">
        予約のキャンセルで不要になったシフトに入っていたスタッフへ通知しています。シフト自体は自動では変更されません
        （カレンダーから整理してください）。未承認のまま前日になると、管理者へ再通知します。
      </p>
      {unacked.length === 0 ? (
        <p className="muted">未承認の通知はありません。</p>
      ) : (
        <div className="req-history">
          {unacked.map((n) => (
            <div key={n.id} className="req-item">
              <span className="req-status pending">未承認</span>
              <span className="req-text">
                {fmtDate(n.shiftDate)} ／ {n.title}（{names[n.userId] ?? "スタッフ"}さん）
                {n.adminRemindedAt ? " ／ 再通知済み" : ""}
              </span>
            </div>
          ))}
        </div>
      )}
      {acked.length > 0 && (
        <div className="req-history">
          {acked.map((n) => (
            <div key={n.id} className="req-item">
              <span className="req-status approved">承認済み</span>
              <span className="req-text">
                {fmtDate(n.shiftDate)} ／ {n.title}（{names[n.userId] ?? "スタッフ"}さん）
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
