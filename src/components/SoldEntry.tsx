import { useState, type Dispatch, type SetStateAction } from "react";
import type { CafeMenuItem, CafeReportItem } from "../types";
import {
  asksTemperature,
  choiceSteps,
  groupByCategory,
  lineFromChoice,
  lineKey,
  optionLabel,
  plainName,
  showCategoryHeadings,
  tempClass,
  type Choice,
} from "../lib/cafeMenu";
import { yen } from "./CafeFinance";
import ChoiceModal from "./ChoiceModal";
import MenuName from "./MenuName";
import QtyTile from "./QtyTile";

// 日報の手入力の1行。数は入力途中の文字列のまま持つ
export type SoldLine = Omit<CafeReportItem, "qty"> & { qty: string };

export const soldQty = (l: SoldLine): number => Math.max(0, Math.floor(Number(l.qty) || 0));

export const soldLinesOf = (items: CafeReportItem[] | undefined): SoldLine[] =>
  (items ?? []).map((i) => ({ ...i, qty: String(i.qty) }));

// レジを使わない日の「売れた商品」の入力。種類や HOT / ICE がある商品は、選んでから数を入れる。
export default function SoldEntry({
  menu,
  lines,
  setLines,
}: {
  menu: CafeMenuItem[];
  lines: SoldLine[];
  setLines: Dispatch<SetStateAction<SoldLine[]>>;
}) {
  const [choosing, setChoosing] = useState<CafeMenuItem | null>(null);
  const same = (a: SoldLine, b: SoldLine) => lineKey(a) === lineKey(b) && a.price === b.price;

  // 日報にすでにある商品の価格は、そのまま使う（あとから価格を変えても過去の売上が動かない）
  function newLine(cur: SoldLine[], m: CafeMenuItem, choice: Choice): SoldLine {
    const price = cur.find((l) => l.menuId === m.id)?.price ?? m.price;
    return { ...lineFromChoice(m, menu, choice), price, qty: "0" };
  }

  // 行の数を変える。なければ追加し、0にした行は消す
  function setQty(target: SoldLine, next: (cur: string) => string, removeAtZero = false) {
    setLines((cur) => {
      const found = cur.find((l) => same(l, target));
      const qty = next(found?.qty ?? "");
      if (removeAtZero && qty === "0") return cur.filter((l) => !same(l, target));
      return found
        ? cur.map((l) => (same(l, target) ? { ...l, qty } : l))
        : [...cur, { ...target, qty }];
    });
  }
  const step = (delta: number) => (cur: string) =>
    String(Math.max(0, Math.floor(Number(cur) || 0) + delta));

  // 登録中の商品と、日報にはあるが削除された商品
  const entries = [
    ...menu.map((m) => ({ id: m.id, product: m as CafeMenuItem | null, category: m.category })),
    ...lines
      .filter((l) => !menu.some((m) => m.id === l.menuId))
      .map((l) => ({ id: lineKey(l) + l.price, product: null, category: undefined, line: l })),
  ] as { id: string; product: CafeMenuItem | null; category: CafeMenuItem["category"]; line?: SoldLine }[];
  const groups = groupByCategory(entries, (e) => e.category);

  if (entries.length === 0)
    return (
      <p className="muted small">
        まだ販売商品が登録されていません。下の「販売商品の登録」から追加してください。
      </p>
    );

  return (
    <>
      {groups.map((g) => (
        <div key={g.key}>
          {showCategoryHeadings(groups) && <div className="menu-heading">{g.label}</div>}
          <div className="sold-grid">
            {g.items.map(({ id, product, line }) => {
              if (!product) {
                // 登録を解除した商品
                return (
                  <QtyTile
                    key={id}
                    className={tempClass(line!.name)}
                    name={
                      <>
                        <MenuName name={line!.name} />
                        <span className="tag muted"> 登録解除済み</span>
                      </>
                    }
                    lines={[yen(line!.price)]}
                    value={line!.qty}
                    unit="個"
                    onChange={(next) =>
                      setQty(line!, typeof next === "function" ? next : () => next)
                    }
                  />
                );
              }

              const own = lines.filter((l) => l.menuId === product.id);
              const needsChoice = choiceSteps(product, menu).length > 0;
              const simple =
                !needsChoice &&
                own.length <= 1 &&
                (own.length === 0 || own[0].name === plainName(product.name));

              if (simple) {
                const target = own[0] ?? newLine(lines, product, { id: product.id });
                return (
                  <QtyTile
                    key={id}
                    className={tempClass(product.name)}
                    name={<MenuName name={product.name} />}
                    lines={[yen(target.price)]}
                    value={own[0]?.qty ?? ""}
                    unit="個"
                    onChange={(next) =>
                      setQty(target, typeof next === "function" ? next : () => next)
                    }
                  />
                );
              }

              const on = own.some((l) => soldQty(l) > 0);
              return (
                <div key={id} className={`sold-tile choice-tile ${on ? "on" : ""}`}>
                  <div className="choice-head">
                    <div>
                      <div className="sold-name">{plainName(product.name)}</div>
                      <div className="sold-price">{yen(own[0]?.price ?? product.price)}</div>
                    </div>
                    {needsChoice && (
                      <button type="button" className="ghost mini" onClick={() => setChoosing(product)}>
                        ＋ {asksTemperature(product, menu) ? "選んで追加" : "種類を選んで追加"}
                      </button>
                    )}
                  </div>
                  {own.map((l) => {
                    const label = optionLabel(l.name, product.name);
                    return (
                      <div key={lineKey(l) + l.price} className="reg-line choice-row">
                        <span className="reg-line-name">
                          {label}
                          {l.parts && (
                            <span className="reg-line-parts">
                              {l.parts
                                .map((x) => (x.qty > 1 ? `${x.name} ×${x.qty}` : x.name))
                                .join("＋")}
                            </span>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => setQty(l, step(-1), true)}
                          aria-label={`${label}を減らす`}
                        >
                          −
                        </button>
                        <input
                          type="number"
                          min={0}
                          inputMode="numeric"
                          value={l.qty}
                          onChange={(e) => setQty(l, () => e.target.value)}
                          aria-label={`${plainName(product.name)} ${label}の数`}
                        />
                        <button type="button" onClick={() => setQty(l, step(1))} aria-label={`${label}を増やす`}>
                          ＋
                        </button>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {choosing && (
        <ChoiceModal
          item={choosing}
          menu={menu}
          onClose={() => setChoosing(null)}
          onDone={(choice) => {
            setLines((cur) => {
              const added = newLine(cur, choosing, choice);
              const found = cur.find((l) => same(l, added));
              return found
                ? cur.map((l) => (same(l, added) ? { ...l, qty: step(1)(l.qty) } : l))
                : [...cur, { ...added, qty: "1" }];
            });
            setChoosing(null);
          }}
        />
      )}
    </>
  );
}
