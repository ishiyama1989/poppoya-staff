import type { CafeReportItem } from "../types";
import { countSingles, hasSetParts } from "../lib/cafeMenu";

// セットが売れたときの、単品ごとの数（単品で売れた数＋セットの中身）。セットがなければ何も出さない。
export default function SingleCounts({ items }: { items: CafeReportItem[] }) {
  if (!hasSetParts(items)) return null;
  return (
    <div style={{ marginTop: 14 }}>
      <strong className="small">単品の数（セットの中身を含む）</strong>
      <div className="manage-grid">
        {countSingles(items).map((c) => (
          <div key={c.key} className="manage-tile">
            <div className="manage-name">{c.name}</div>
            <div className="manage-sub">
              {c.qty}個{c.fromSet > 0 ? `（うちセット ${c.fromSet}）` : ""}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
