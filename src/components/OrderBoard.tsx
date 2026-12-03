import { useState } from "react";
import type { CafeSale } from "../types";
import { parseMenuName } from "../lib/cafeMenu";
import { madeOf, remainingCount, remainingToMake, ticketMade } from "../lib/orders";
import { flushCafeSales, setMade, setServed, ticketsOn } from "../store";

const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });

// 商品名（HOT / ICE は札にする）
function ItemName({ name }: { name: string }) {
  const { base, temp } = parseMenuName(name);
  return (
    <>
      {temp && <span className={`temp-badge ${temp.toLowerCase()}`}>{temp}</span>}
      {base}
    </>
  );
}

// 注文票の明細。onToggle があるときは、押すと「作った」にチェックが入る
export function TicketLines({
  sale,
  onToggle,
}: {
  sale: CafeSale;
  onToggle?: (n: number) => void;
}) {
  return (
    <>
      {sale.items.map((i, n) => {
        const made = madeOf(sale, n);
        const full = made >= i.qty;
        const Tag = onToggle ? "button" : "div";
        return (
          <Tag
            key={n}
            type={onToggle ? "button" : undefined}
            className={`ticket-line ${full ? "ok" : ""}`}
            onClick={onToggle ? () => onToggle(n) : undefined}
          >
            <span className="ticket-check">{full ? "✓" : i.qty > 1 && made > 0 ? `${made}/${i.qty}` : ""}</span>
            <span className="ticket-name">
              <ItemName name={i.name} />
              {i.qty > 1 && <span className="ticket-qty"> ×{i.qty}</span>}
              {i.parts && (
                <span className="ticket-parts">
                  中身: {i.parts.map((p) => (p.qty > 1 ? `${p.name} ×${p.qty}` : p.name)).join("＋")}
                </span>
              )}
            </span>
          </Tag>
        );
      })}
    </>
  );
}

type Stage = "open" | "made" | "served";

// 注文ボード：今日の注文を、作り終えたかどうかで分けて管理する
export default function OrderBoard({ date, onChange }: { date: string; onChange: () => void }) {
  const [stage, setStage] = useState<Stage>("open");
  const tickets = ticketsOn(date);
  const stageOf = (s: CafeSale): Stage => (s.servedAt ? "served" : ticketMade(s) ? "made" : "open");
  const counts = {
    open: tickets.filter((s) => stageOf(s) === "open").length,
    made: tickets.filter((s) => stageOf(s) === "made").length,
    served: tickets.filter((s) => stageOf(s) === "served").length,
  };
  const shown = tickets.filter((s) => stageOf(s) === stage);
  if (stage === "served") shown.reverse(); // 渡した順に新しいものから
  const toMake = remainingToMake(tickets.filter((s) => stageOf(s) === "open"));

  function changed() {
    flushCafeSales(); // 通信できれば、すぐ送る
    onChange();
  }

  const stages: { key: Stage; label: string }[] = [
    { key: "open", label: "未完成" },
    { key: "made", label: "完成・受け渡し待ち" },
    { key: "served", label: "受け渡し済み" },
  ];

  return (
    <div>
      <div className="make-list">
        <div className="muted small">いま作るもの（未完成の注文をまとめた数）</div>
        {toMake.length === 0 ? (
          <div>すべて作り終えました</div>
        ) : (
          <div className="make-items">
            {toMake.map((m) => (
              <span key={m.name} className="make-item">
                <ItemName name={m.name} /> <strong>×{m.qty}</strong>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="reg-tabs" role="group" aria-label="注文の状態">
        {stages.map((s) => (
          <button
            key={s.key}
            type="button"
            className={stage === s.key ? "on" : ""}
            aria-pressed={stage === s.key}
            onClick={() => setStage(s.key)}
          >
            {s.label} {counts[s.key]}
          </button>
        ))}
      </div>
      {stage === "open" && tickets.length > 0 && (
        <p className="muted small" style={{ marginTop: 0 }}>
          商品を押すと「作った」にチェックが入ります。もう一度押すと戻ります。
        </p>
      )}

      {shown.length === 0 ? (
        <p className="muted">
          {tickets.length === 0
            ? "今日の注文はまだありません。会計すると、ここに注文票が出ます。"
            : "該当する注文はありません。"}
        </p>
      ) : (
        <div className="ticket-grid">
          {shown.map((s) => (
            <div key={s.id} className={`ticket ${stage === "served" ? "served" : ""}`}>
              <div className="ticket-head">
                <span className="ticket-no">No.{s.orderNo}</span>
                <span className="muted small">{timeLabel(s.soldAt)}</span>
                <span className="ticket-state">
                  {stage === "open" ? `残り ${remainingCount(s)}点` : stage === "made" ? "完成" : "渡し済み"}
                </span>
              </div>
              <TicketLines
                sale={s}
                onToggle={
                  stage === "served"
                    ? undefined
                    : (n) => {
                        setMade(s.id, n, madeOf(s, n) >= s.items[n].qty ? 0 : madeOf(s, n) + 1);
                        changed();
                      }
                }
              />
              {stage === "made" && (
                <button
                  className="primary full"
                  onClick={() => {
                    setServed(s.id, true);
                    changed();
                  }}
                >
                  受け渡した
                </button>
              )}
              {stage === "served" && (
                <button
                  className="ghost full"
                  onClick={() => {
                    setServed(s.id, false);
                    changed();
                  }}
                >
                  受け渡し待ちに戻す
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
