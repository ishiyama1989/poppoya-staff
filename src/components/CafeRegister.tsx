import { useRef, useState } from "react";
import {
  CAFE_PAYMENTS,
  CAFE_PAYMENT_LABEL,
  type CafeMenuItem,
  type CafePayment,
  type CafeSale,
  type User,
} from "../types";
import {
  activeCafeSalesOn,
  addCafeSale,
  cafeReportOn,
  flushCafeSales,
  getCafeMenuItems,
  getCafeSales,
  moveCafeMenuItem,
  summarizeSales,
  unsentCafeSalesCount,
  voidCafeSale,
} from "../store";
import {
  asksTemperature,
  choiceSteps,
  composeItemName,
  groupByCategory,
  mergeForDisplay,
  plainName,
  setParts,
  showCategoryHeadings,
  tempClass,
  type MenuGroupKey,
  type Temperature,
} from "../lib/cafeMenu";
import EditModal from "./EditModal";
import MenuName from "./MenuName";
import SingleCounts from "./SingleCounts";
import { WEEKDAYS, todayStr } from "../lib/date";
import { yen } from "./CafeFinance";

const CART_KEY = "sns_cafe_cart"; // 会計前の注文（タブを切り替えても消えないように残す）

function readCart(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(CART_KEY) ?? "{}");
  } catch {
    return {};
  }
}

// 注文1行の内容。同じ商品でも、選んだ種類や HOT / ICE が違えば別の行にする
interface Choice {
  id: string; // 商品ID
  variant?: string; // 選んだ種類
  temp?: Temperature;
  parts?: Record<string, string[]>; // セットの中身ごとに選んだ種類
}

const cartKey = (c: Choice): string => {
  // 同じ組み合わせは同じ行になるように、順番をそろえる
  const parts = Object.keys(c.parts ?? {})
    .sort()
    .map((k) => [k, [...c.parts![k]].sort()]);
  return JSON.stringify([c.id, c.variant ?? "", c.temp ?? "", parts]);
};

function parseCartKey(key: string): Choice {
  if (!key.startsWith("[")) {
    // 以前の形式（「商品ID」「商品ID#HOT」）
    const [id, temp] = key.split("#");
    return { id, temp: temp as Temperature | undefined };
  }
  const [id, variant, temp, parts] = JSON.parse(key);
  return {
    id,
    variant: variant || undefined,
    temp: temp || undefined,
    parts: Object.fromEntries(parts),
  };
}

const dateLabel = (date: string) =>
  `${date.slice(5).replace("-", "/")}（${WEEKDAYS[new Date(`${date}T00:00:00`).getDay()]}）`;
const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
const partsLabel = (parts: NonNullable<CafeSale["items"][number]["parts"]>) =>
  parts.map((x) => (x.qty > 1 ? `${x.name} ×${x.qty}` : x.name)).join("＋");
const itemsLabel = (s: CafeSale) =>
  s.items
    .map((i) => {
      const name = i.qty > 1 ? `${i.name} ×${i.qty}` : i.name;
      return i.parts ? `${name}〔${partsLabel(i.parts)}〕` : name;
    })
    .join("、");

// LOCOMO CAFEのレジ（カフェ管理人だけが使う）。会計の記録は日報の「売れた商品」と売上に自動で反映される。
export default function CafeRegister({
  me,
  onSalesChange,
}: {
  me: User;
  onSalesChange?: () => void; // タブの「未送信」件数を更新するため
}) {
  const [version, setVersion] = useState(0);
  void version;
  const refresh = () => {
    setVersion((v) => v + 1);
    onSalesChange?.();
  };

  const menu = getCafeMenuItems();
  const groups = groupByCategory(menu, (m) => m.category);
  const headings = showCategoryHeadings(groups);
  const [filter, setFilter] = useState<MenuGroupKey | "all">("drink"); // 最初はドリンクを表示
  // 選んでいるカテゴリーに商品がないときは「すべて」を表示する
  const shown = filter === "all" ? groups : groups.filter((g) => g.key === filter);
  const visibleGroups = shown.length > 0 ? shown : groups;
  const activeFilter = shown.length > 0 ? filter : "all";
  const [cart, setCartState] = useState<Record<string, number>>(readCart);
  const [payment, setPayment] = useState<CafePayment>("cash");
  const [received, setReceived] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<CafeSale | null>(null); // 直前の会計（お釣りを見せる）
  const [sending, setSending] = useState(false);
  const lock = useRef(false); // 連打で二重に会計しないように
  // 種類や HOT / ICE を選んでいる商品と、ここまでに選んだ内容
  const [choosing, setChoosing] = useState<{ item: CafeMenuItem; picks: string[] } | null>(null);
  // ボタンの並び替え中は、商品を押しても注文に入らない
  const [sorting, setSorting] = useState(false);
  const [pickedId, setPickedId] = useState<string | null>(null); // 動かす商品
  const [sortMessage, setSortMessage] = useState("");

  const today = todayStr();
  const [viewDate, setViewDate] = useState(today);

  function setCart(next: Record<string, number>) {
    setCartState(next);
    localStorage.setItem(CART_KEY, JSON.stringify(next));
    setError("");
    setDone(null);
    lock.current = false;
  }
  function change(id: string, delta: number) {
    const qty = (cart[id] ?? 0) + delta;
    const next = { ...cart };
    if (qty > 0) next[id] = qty;
    else delete next[id];
    setCart(next);
  }

  // 削除された商品は注文から外して数える。並びはレジのボタンの順
  const cartEntries = Object.entries(cart)
    .filter(([, qty]) => qty > 0)
    .map(([key, qty]) => ({ key, qty, choice: parseCartKey(key) }));
  const lines = menu.flatMap((m) =>
    cartEntries
      .filter((e) => e.choice.id === m.id)
      .sort((a, b) => a.key.localeCompare(b.key))
      .map(({ key, qty, choice }) => {
        const parts = setParts(m, menu, choice.temp, choice.parts);
        // セットで選んだ種類は、名前にも出して注文を見分けられるようにする
        const picked = choice.variant ? [choice.variant] : Object.values(choice.parts ?? {}).flat();
        return {
          key,
          menuId: m.id,
          name: composeItemName(m.name, picked, choice.temp),
          price: m.price,
          qty,
          parts,
        };
      })
  );
  const qtyInCart = (id: string) =>
    cartEntries.filter((e) => e.choice.id === id).reduce((s, e) => s + e.qty, 0);

  // 商品を押したとき：選ぶものがあれば順番に聞き、なければそのまま注文に入れる
  function tapItem(m: CafeMenuItem) {
    if (choiceSteps(m, menu).length > 0) setChoosing({ item: m, picks: [] });
    else change(cartKey({ id: m.id }), 1);
  }

  const steps = choosing ? choiceSteps(choosing.item, menu) : [];
  const step = choosing ? steps[choosing.picks.length] : undefined;

  function pickOption(value: string) {
    if (!choosing) return;
    const picks = [...choosing.picks, value];
    if (picks.length < steps.length) return setChoosing({ ...choosing, picks });
    const choice: Choice = { id: choosing.item.id, parts: {} };
    steps.forEach((s, n) => {
      if (s.isTemperature) choice.temp = picks[n] as Temperature;
      else if (s.componentId) (choice.parts![s.componentId] ??= []).push(picks[n]);
      else choice.variant = picks[n];
    });
    change(cartKey(choice), 1);
    setChoosing(null);
  }
  const total = lines.reduce((s, l) => s + l.price * l.qty, 0);
  const receivedNum = Number(received) || 0;
  const changeAmount = receivedNum - total;

  async function send() {
    setSending(true);
    await flushCafeSales();
    setSending(false);
    refresh();
  }

  function pay() {
    if (lock.current) return;
    if (lines.length === 0) return setError("先に商品を追加してください");
    if (payment === "cash") {
      if (received.trim() === "")
        return setError("お預かり金額を入力してください（ぴったりなら「ちょうど」）");
      if (receivedNum < total) return setError("お預かり金額が足りません");
    }
    const date = todayStr();
    if (
      activeCafeSalesOn(date).length === 0 &&
      (cafeReportOn(date)?.sales ?? 0) > 0 &&
      !confirm(
        "今日の日報には手入力の売上があります。レジで会計すると、今日の売上はレジの記録に置き換わります。続けますか？"
      )
    )
      return;
    lock.current = true;
    const sale = addCafeSale({
      userId: me.id,
      date,
      items: lines.map(({ menuId, name, price, qty, parts }) => ({
        menuId,
        name,
        price,
        qty,
        ...(parts && { parts }),
      })),
      payment,
      received: payment === "cash" ? receivedNum : undefined,
    });
    setCartState({});
    localStorage.removeItem(CART_KEY);
    setReceived("");
    setError("");
    setDone(sale);
    setViewDate(date);
    send();
  }

  // 選んだ商品と同じカテゴリー（画面で一緒に並ぶ商品）
  const picked = menu.find((m) => m.id === pickedId);
  const siblings = picked ? menu.filter((m) => m.category === picked.category) : [];
  const pickedAt = picked ? siblings.findIndex((m) => m.id === picked.id) : -1;

  function move(targetId: string) {
    if (!picked) return;
    moveCafeMenuItem(picked.id, targetId);
    setSortMessage("");
    refresh();
  }

  function tapForSort(m: CafeMenuItem) {
    if (!picked) {
      setPickedId(m.id);
      setSortMessage("");
    } else if (picked.id === m.id) {
      setPickedId(null);
    } else if (picked.category !== m.category) {
      setSortMessage("違うカテゴリーの位置には移動できません。同じカテゴリーの中で移動してください。");
    } else {
      move(m.id);
      setPickedId(null);
    }
  }

  function endSorting() {
    setSorting(false);
    setPickedId(null);
    setSortMessage("");
  }

  const menuButton = (m: CafeMenuItem) => (
    <button
      key={m.id}
      type="button"
      className={`reg-item ${tempClass(m.name)} ${
        sorting ? `sorting ${pickedId === m.id ? "picked" : ""}` : qtyInCart(m.id) ? "on" : ""
      }`}
      aria-pressed={sorting ? pickedId === m.id : undefined}
      onClick={() => {
        if (sorting) tapForSort(m);
        else tapItem(m);
      }}
    >
      <span className="reg-item-name">
        <MenuName
          name={m.name}
          choose={asksTemperature(m, menu)}
          pick={choiceSteps(m, menu).some((s) => !s.isTemperature)}
        />
      </span>
      <span className="reg-item-price">{yen(m.price)}</span>
      {!sorting && qtyInCart(m.id) ? <span className="reg-item-qty">{qtyInCart(m.id)}</span> : null}
    </button>
  );

  const allSales = getCafeSales();
  const dates = [...new Set([today, ...allSales.map((s) => s.date)])].sort().reverse();
  const todaySales = activeCafeSalesOn(today);
  const daySales = allSales.filter((s) => s.date === viewDate);
  const dayActive = daySales.filter((s) => !s.voidedAt);
  const dayTotal = dayActive.reduce((s, x) => s + x.total, 0);
  const byPayment = CAFE_PAYMENTS.map((p) => ({
    p,
    amount: dayActive.filter((s) => s.payment === p).reduce((s, x) => s + x.total, 0),
  }));
  const daySummary = summarizeSales(dayActive);
  const soldItems = mergeForDisplay(daySummary).sort((a, b) => b.qty - a.qty);
  const unsent = unsentCafeSalesCount();

  return (
    <div className="requests-view">
      <div className="reg-head">
        <h2>レジ</h2>
        <span>
          今日の売上 <strong>{yen(todaySales.reduce((s, x) => s + x.total, 0))}</strong>・
          {todaySales.length}件
        </span>
        {unsent > 0 ? (
          <span className="reg-unsent" role="status">
            ⚠️ 未送信 {unsent}件
            <button className="ghost mini" onClick={send} disabled={sending}>
              {sending ? "送信中…" : "再送信"}
            </button>
          </span>
        ) : (
          <span className="reg-sent">✓ 送信済み</span>
        )}
      </div>
      {unsent > 0 && !sending && (
        <p className="muted small" style={{ marginTop: 0 }}>
          未送信の会計はこの端末に残っています。通信できるようになると自動で送ります。送信が終わるまで、
          ブラウザのデータは消さないでください。
        </p>
      )}

      {choosing && step && (
        <EditModal title={plainName(choosing.item.name)} onClose={() => setChoosing(null)}>
          <p style={{ marginTop: 0, fontWeight: 700 }}>
            {step.isTemperature ? "HOT か ICE を選んでください" : `${step.title} の種類を選んでください`}
            {steps.length > 1 && (
              <span className="muted small">
                {" "}
                （{choosing.picks.length + 1} / {steps.length}）
              </span>
            )}
          </p>
          <div className={step.isTemperature ? "temp-choice" : "variant-choice"}>
            {step.options.map((o) => (
              <button
                key={o}
                type="button"
                className={step.isTemperature ? o.toLowerCase() : ""}
                onClick={() => pickOption(o)}
              >
                {o}
              </button>
            ))}
          </div>
          {choosing.picks.length > 0 && (
            <button
              type="button"
              className="ghost full"
              onClick={() => setChoosing({ ...choosing, picks: choosing.picks.slice(0, -1) })}
            >
              ‹ 前の選択に戻る
            </button>
          )}
        </EditModal>
      )}

      <div className={`reg-layout ${sorting ? "sorting" : ""}`}>
        <div>
          {sorting && (
            <div className="reg-sortbar" role="status">
              <div>
                {picked ? (
                  <>
                    <strong>{plainName(picked.name)}</strong> の移動先の商品を押してください
                  </>
                ) : (
                  "動かしたい商品を押してください"
                )}
              </div>
              {sortMessage && <div className="reg-sortwarn">{sortMessage}</div>}
              <div className="reg-sortbtns">
                <button
                  type="button"
                  className="ghost mini"
                  disabled={pickedAt <= 0}
                  onClick={() => move(siblings[pickedAt - 1].id)}
                >
                  ◀ 前へ
                </button>
                <button
                  type="button"
                  className="ghost mini"
                  disabled={pickedAt < 0 || pickedAt >= siblings.length - 1}
                  onClick={() => move(siblings[pickedAt + 1].id)}
                >
                  後ろへ ▶
                </button>
                <button type="button" className="primary mini" onClick={endSorting}>
                  並び替えを終える
                </button>
              </div>
            </div>
          )}
          {menu.length === 0 ? (
            <p className="muted">
              販売商品がまだありません。「カフェ日報」の一番下の「販売商品の登録」で追加してください。
            </p>
          ) : (
            <>
              {headings && (
                <div className="reg-tabs" role="group" aria-label="カテゴリー">
                  {[...groups, { key: "all" as const, label: "すべて" }].map((g) => (
                    <button
                      key={g.key}
                      type="button"
                      className={activeFilter === g.key ? "on" : ""}
                      aria-pressed={activeFilter === g.key}
                      onClick={() => setFilter(g.key)}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
              )}
              {visibleGroups.map((g) => (
                <div key={g.key}>
                  {headings && activeFilter === "all" && <div className="menu-heading">{g.label}</div>}
                  <div className="reg-menu">{g.items.map(menuButton)}</div>
                </div>
              ))}
              {!sorting && (
                <button type="button" className="ghost mini reg-sortstart" onClick={() => setSorting(true)}>
                  ⇅ ボタンの並び替え
                </button>
              )}
            </>
          )}
        </div>

        <div className={`settings-card reg-order ${sorting ? "reg-hidden" : ""}`}>
          {done && (
            <div className="reg-done" role="status">
              <div>
                ✓ 会計しました（{yen(done.total)}・{CAFE_PAYMENT_LABEL[done.payment]}）
              </div>
              {done.payment === "cash" && (
                <div className="reg-done-change">
                  お釣り {yen((done.received ?? 0) - done.total)}
                </div>
              )}
            </div>
          )}
          {lines.length === 0 ? (
            <p className="muted small">商品を押すと注文に追加されます。</p>
          ) : (
            lines.map((l) => (
              <div key={l.key} className="reg-line">
                <span className="reg-line-name">
                  {l.name}
                  {l.parts && (
                    <span className="reg-line-parts">
                      {partsLabel(l.parts)}
                    </span>
                  )}
                </span>
                <button type="button" onClick={() => change(l.key, -1)} aria-label={`${l.name}を減らす`}>
                  −
                </button>
                <span className="reg-line-qty">{l.qty}</span>
                <button type="button" onClick={() => change(l.key, 1)} aria-label={`${l.name}を増やす`}>
                  ＋
                </button>
                <span className="reg-line-amount">{yen(l.price * l.qty)}</span>
              </div>
            ))
          )}

          <div className="reg-total">
            <span>合計</span>
            <strong>{yen(total)}</strong>
          </div>

          <div className="reg-pays">
            {CAFE_PAYMENTS.map((p) => (
              <button
                key={p}
                type="button"
                className={payment === p ? "on" : ""}
                aria-pressed={payment === p}
                onClick={() => {
                  setPayment(p);
                  setError("");
                }}
              >
                {CAFE_PAYMENT_LABEL[p]}
              </button>
            ))}
          </div>

          {payment === "cash" && (
            <>
              <label className="reg-cash">
                お預かり
                <input
                  type="number"
                  min={0}
                  inputMode="numeric"
                  value={received}
                  onChange={(e) => {
                    setReceived(e.target.value);
                    setError("");
                  }}
                />
                円
              </label>
              <div className="reg-quick">
                <button
                  type="button"
                  onClick={() => {
                    if (total > 0) setReceived(String(total));
                    setError("");
                  }}
                >
                  ちょうど
                </button>
                {[1000, 5000, 10000].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => {
                      setReceived(String(v));
                      setError("");
                    }}
                  >
                    {yen(v)}
                  </button>
                ))}
              </div>
              <div className="reg-change">
                <span>お釣り</span>
                <strong
                  style={changeAmount < 0 && received !== "" ? { color: "var(--danger)" } : undefined}
                >
                  {received === "" || total === 0
                    ? "—"
                    : changeAmount < 0
                      ? `不足 ${yen(-changeAmount)}`
                      : yen(changeAmount)}
                </strong>
              </div>
            </>
          )}

          {error && <p className="error">{error}</p>}
          <button className="primary full reg-pay" onClick={pay}>
            会計する
          </button>
          {lines.length > 0 && (
            <button
              className="ghost full"
              onClick={() => {
                setCart({});
                setReceived("");
              }}
            >
              注文を消す
            </button>
          )}
        </div>
      </div>

      <div className={`settings-card ${sorting ? "reg-hidden" : ""}`} style={{ marginTop: 20 }}>
        <div className="reg-sales-head">
          <h3 style={{ margin: 0 }}>売上管理</h3>
          <select value={viewDate} onChange={(e) => setViewDate(e.target.value)} aria-label="表示する日">
            {dates.map((d) => (
              <option key={d} value={d}>
                {dateLabel(d)}
                {d === today ? " 今日" : ""}
              </option>
            ))}
          </select>
        </div>
        <div className="month-profit" style={{ color: "var(--primary)" }}>
          {yen(dayTotal)}
        </div>
        <p className="muted small" style={{ textAlign: "center", margin: "0 0 8px" }}>
          会計 {dayActive.length}件
        </p>
        <div className="month-cols reg-cols">
          {byPayment.map((b) => (
            <div key={b.p}>
              <div className="muted small">{CAFE_PAYMENT_LABEL[b.p]}</div>
              <strong>{yen(b.amount)}</strong>
            </div>
          ))}
        </div>

        {soldItems.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <strong className="small">売れた商品</strong>
            <div className="manage-grid">
              {soldItems.map((i, n) => (
                <div key={`${i.menuId}|${i.name}|${i.price}|${n}`} className="manage-tile">
                  <div className="manage-name">{i.name}</div>
                  <div className="manage-sub">
                    {i.qty}個・{yen(i.price * i.qty)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <SingleCounts items={daySummary} />

        <strong className="small" style={{ display: "block", marginTop: 14 }}>
          会計の履歴
        </strong>
        {daySales.length === 0 ? (
          <p className="muted small">この日の会計はまだありません。</p>
        ) : (
          daySales.map((s) => (
            <div key={s.id} className={`reg-history ${s.voidedAt ? "voided" : ""}`}>
              <span className="muted">{timeLabel(s.soldAt)}</span>
              <span className="reg-history-items">{itemsLabel(s)}</span>
              <span className="muted">{CAFE_PAYMENT_LABEL[s.payment]}</span>
              <span className="reg-history-total">{yen(s.total)}</span>
              {s.voidedAt ? (
                <span className="tag muted">取消済み</span>
              ) : (
                <button
                  className="ghost danger mini"
                  onClick={() => {
                    if (!confirm(`${timeLabel(s.soldAt)}の会計（${yen(s.total)}）を取り消しますか？`)) return;
                    voidCafeSale(s.id);
                    setDone(null);
                    send();
                  }}
                >
                  取り消し
                </button>
              )}
            </div>
          ))
        )}
        <p className="muted small" style={{ marginBottom: 0 }}>
          表示できるのは直近2か月の会計です。月ごとの売上と利益は「カフェ日報」で確認できます。
        </p>
      </div>
    </div>
  );
}
