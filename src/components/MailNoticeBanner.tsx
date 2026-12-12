import { useState } from "react";
import { getReservations } from "../store";
import { resolveMailNotices, type MailNotice } from "../lib/mailNotices";

const fmtDate = (d: string) => d.replace(/-/g, "/");
const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

// トップページ（カレンダー）の上に出す、予約メール連携のお知らせ（オーナー用）。
//  ・要確認：「設定 → 予約メール連携」で変換ルールの追加や再処理をする（ここでは直接変更しない）
//  ・新しい予約：メールから自動登録された予約。内容を見て「確認した」を押すと消える
export default function MailNoticeBanner({
  notices,
  onOpenSettings,
  onChanged,
}: {
  notices: MailNotice[];
  onOpenSettings: () => void;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const reviews = notices.filter((n) => n.result === "review");
  const created = notices.filter((n) => n.result === "created");
  if (reviews.length === 0 && created.length === 0) return null;

  const reservations = new Map(getReservations().map((r) => [r.id, r]));

  async function confirm(ids: string[]) {
    setBusy(true);
    const ok = await resolveMailNotices(ids);
    setBusy(false);
    if (!ok) alert("「確認した」にできませんでした。通信を確認して、もう一度お試しください");
    onChanged();
  }

  return (
    <div className="mail-notices">
      {reviews.length > 0 && (
        <div className="mail-notice warn">
          <div className="mail-notice-head">
            <strong>⚠ 予約メールの確認が必要です（{reviews.length}件）</strong>
            <button className="primary mail-notice-btn" onClick={onOpenSettings}>
              確認する
            </button>
          </div>
          <ul>
            {reviews.slice(0, 5).map((n) => (
              <li key={n.id}>
                {n.site ?? "予約サイト不明"} {n.bookingNo ?? ""}
                <span className="muted small">（{fmtTime(n.createdAt)}）</span>
                {n.detail && <div className="muted small">{n.detail}</div>}
              </li>
            ))}
            {reviews.length > 5 && <li className="muted small">ほか{reviews.length - 5}件</li>}
          </ul>
          <p className="muted small">「設定 → 予約メール連携」で、変換ルールの追加や「再処理」ができます。</p>
        </div>
      )}

      {created.length > 0 && (
        <div className="mail-notice info">
          <div className="mail-notice-head">
            <strong>🆕 新しい予約が入りました（{created.length}件）</strong>
            <button className="primary mail-notice-btn" disabled={busy} onClick={() => confirm(created.map((n) => n.id))}>
              ✓ 確認した
            </button>
          </div>
          <ul>
            {created.slice(0, 5).map((n) => {
              const r = n.reservationId ? reservations.get(n.reservationId) : undefined;
              return (
                <li key={n.id}>
                  {r ? (
                    <>
                      {fmtDate(r.checkinDate)}〜{fmtDate(r.checkoutDate)} ／ {r.roomType || "部屋未確認"} ／ 大人{r.adults}名
                      {r.children + r.infants + (r.childrenTotal ?? 0) > 0 &&
                        `・子供${r.children + r.infants + (r.childrenTotal ?? 0)}名`}
                      {r.planName && <div className="muted small">{r.planName}</div>}
                      <div className="muted small">
                        {n.site ?? r.extSite ?? ""} {n.bookingNo ?? ""}（{fmtTime(n.createdAt)}に登録）
                      </div>
                    </>
                  ) : (
                    <>
                      {n.site ?? ""} {n.bookingNo ?? ""}
                      <span className="muted small">（{fmtTime(n.createdAt)}に登録。内容を読み込み中です）</span>
                    </>
                  )}
                </li>
              );
            })}
            {created.length > 5 && <li className="muted small">ほか{created.length - 5}件</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
