import { CAFE_PAYMENT_LABEL, type CafeSale } from "../types";
import { parseMenuName } from "../lib/cafeMenu";
import { yen } from "./CafeFinance";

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

// 注文履歴：選んだ日の会計を、新しい順に1件ずつ見せる。取り消しもここでできる（記録は残る）。
export default function OrderHistory({
  sales,
  onVoid,
}: {
  sales: CafeSale[];
  onVoid: (s: CafeSale) => void;
}) {
  if (sales.length === 0) return <p className="muted">この日の注文はまだありません。</p>;
  const list = [...sales].sort((a, b) => b.soldAt.localeCompare(a.soldAt));
  return (
    <div className="order-list">
      {list.map((s) => (
        <div key={s.id} className={`order-card ${s.voidedAt ? "voided" : ""}`}>
          <div className="order-head">
            {s.orderNo ? <span className="order-no">No.{s.orderNo}</span> : null}
            <span className="muted">{timeLabel(s.soldAt)}</span>
            <span className="order-pay">{CAFE_PAYMENT_LABEL[s.payment]}</span>
            <span className="order-total">{yen(s.total)}</span>
          </div>
          <div className="order-lines">
            {s.items.map((i, n) => (
              <div key={n}>
                <ItemName name={i.name} />
                {i.qty > 1 && <span className="order-qty"> ×{i.qty}</span>}
                {i.parts && (
                  <span className="order-parts">
                    中身: {i.parts.map((p) => (p.qty > 1 ? `${p.name} ×${p.qty}` : p.name)).join("＋")}
                  </span>
                )}
              </div>
            ))}
          </div>
          <div className="order-foot">
            {s.payment === "cash" && s.received !== undefined && s.received > s.total ? (
              <span className="muted small">
                お預かり {yen(s.received)}・お釣り {yen(s.received - s.total)}
              </span>
            ) : (
              <span />
            )}
            {s.voidedAt ? (
              <span className="tag muted">取消済み</span>
            ) : (
              <button className="ghost danger mini" onClick={() => onVoid(s)}>
                取り消し
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
