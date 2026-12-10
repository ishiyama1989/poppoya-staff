import { useState } from "react";
import {
  REQUEST_STATUS_LABEL,
  type User,
} from "../types";
import {
  SLOT_FULL_MESSAGE,
  approveRequest,
  getUsers,
  isRequestSlotFull,
  rejectRequest,
  requestsForUser,
} from "../store";
import { sendPushToUsers } from "../lib/push";
import MapLinks from "./MapLinks";
import { StaffCancelNotices } from "./CancelNoticeList";
import type { CancelNotice } from "../lib/cancelNotices";

export default function Requests({
  me,
  cancelNotices = [],
  onNoticesChanged = () => {},
}: {
  me: User;
  cancelNotices?: CancelNotice[];
  onNoticesChanged?: () => void;
}) {
  const [version, setVersion] = useState(0);
  void version;

  const requests = requestsForUser(me.id);
  const users = getUsers();

  const pending = requests.filter((r) => r.status === "pending");
  const history = requests.filter((r) => r.status !== "pending");

  function refresh() {
    setVersion((v) => v + 1);
  }

  return (
    <div className="requests-view">
      <div className="section-head">
        <h2>受けた依頼</h2>
        <p className="muted">
          管理者からの依頼です。承認するとカレンダーに予定として登録されます。
        </p>
      </div>

      <StaffCancelNotices notices={cancelNotices.filter((n) => n.userId === me.id)} onChanged={onNoticesChanged} />

      <h3 className="req-section-title">承認待ち（{pending.length}件）</h3>
      {pending.length === 0 ? (
        <p className="muted">承認待ちの依頼はありません。</p>
      ) : (
        <div className="req-cards">
          {pending.map((r) => (
            <div key={r.id} className="req-card">
              <div className="req-card-head">
                <span className="req-date">{r.date.replace(/-/g, "/")}</span>
              </div>
              <div className="req-card-title">{r.title}</div>
              <div className="req-card-meta">
                🕒 {r.start}–{r.end}
                {r.location ? ` ／ 📍 ${r.location}` : ""}
              </div>
              {r.location && (
                <div className="req-card-meta">
                  <MapLinks query={r.location} />
                </div>
              )}
              <div className="req-card-meta">
                依頼者: {users.find((u) => u.id === r.fromUserId)?.name ?? "管理者"}
              </div>
              {r.note && <div className="req-card-note">{r.note}</div>}
              {isRequestSlotFull(r) && (
                <p className="muted small" style={{ margin: "4px 0", color: "var(--danger)" }}>
                  ⚠️ {SLOT_FULL_MESSAGE}（これ以上承認できません）
                </p>
              )}
              <div className="req-card-actions">
                <button
                  className="ghost danger"
                  onClick={() => {
                    rejectRequest(r.id);
                    sendPushToUsers(
                      [r.fromUserId],
                      "依頼が却下されました",
                      `${me.name}さんが「${r.title}」（${r.date.replace(/-/g, "/")}）を却下しました`
                    );
                    refresh();
                  }}
                >
                  却下
                </button>
                <button
                  className="primary"
                  disabled={isRequestSlotFull(r)}
                  onClick={() => {
                    const res = approveRequest(r.id);
                    if (!res.ok) {
                      alert(res.error);
                      refresh();
                      return;
                    }
                    sendPushToUsers(
                      [r.fromUserId],
                      "依頼が承認されました",
                      `${me.name}さんが「${r.title}」（${r.date.replace(/-/g, "/")}）を承認しました`
                    );
                    refresh();
                  }}
                >
                  承認する
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {history.length > 0 && (
        <>
          <h3 className="req-section-title">履歴</h3>
          <div className="req-history">
            {history.map((r) => (
              <div key={r.id} className="req-item">
                <span className={`req-status ${r.status}`}>
                  {REQUEST_STATUS_LABEL[r.status]}
                </span>
                <span className="req-text">
                  {r.date.replace(/-/g, "/")} ／ {r.title}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
