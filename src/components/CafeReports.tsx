import { useState } from "react";
import {
  CAFE_MENU_CATEGORIES,
  CAFE_MENU_CATEGORY_LABEL,
  type CafeMenuCategory,
  type CafeMenuItem,
  type CafeReport,
  type User,
} from "../types";
import {
  asksTemperature,
  countKey,
  countSingles,
  groupByCategory,
  hasSetParts,
  mergeForDisplay,
  parseMenuName,
  plainName,
  setComponents,
  setParts,
  showCategoryHeadings,
  tempClass,
} from "../lib/cafeMenu";
import MenuName from "./MenuName";
import SingleCounts from "./SingleCounts";
import {
  activeCafeSalesOn,
  addCafeMenuItem,
  cafeReportOn,
  deleteCafeMenuItem,
  cafeHoursOn,
  deleteCafeReport,
  getCafeExpenseItems,
  getCafeHours,
  getCafeMenuItems,
  getCafeOrders,
  getCafeProducts,
  getCafeReports,
  getUsers,
  saveCafeReport,
  updateCafeMenuItem,
} from "../store";
import { WEEKDAYS, todayStr } from "../lib/date";
import { sendPushToUsers } from "../lib/push";
import EditModal from "./EditModal";
import QtyTile, { applyQty, type QtyUpdate } from "./QtyTile";
import {
  CafeExpenseSettings,
  DayBalance,
  ExpenseEditor,
  MonthSummary,
  SixMonthChart,
  expenseOf,
  expenseLabel,
  expensesFromRows,
  productExpenses,
  productLines,
  productsTotal,
  profitColor,
  profitOf,
  rowsFromExpenses,
  rowsTotal,
  shiftMonth,
  totalsFor,
  yen,
  type ExpenseRow,
} from "./CafeFinance";

// 営業時間・メモの表示用（日報の入力画面と一覧で、目立つ枠に大きく出す）
function HoursInfo({
  openTime,
  closeTime,
  note,
  compact,
}: {
  openTime?: string;
  closeTime?: string;
  note?: string;
  compact?: boolean;
}) {
  if (!openTime && !closeTime && !note) return null;
  return (
    <div className={`hours-box ${compact ? "compact" : ""}`}>
      {(openTime || closeTime) && (
        <div className="hours-time">
          🕘 営業時間 {openTime}〜{closeTime}
        </div>
      )}
      {note && <div className="hours-memo">📝 営業メモ: {note}</div>}
    </div>
  );
}

function dateLabel(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  return `${date.replace(/-/g, "/")}（${WEEKDAYS[d.getDay()]}）`;
}

// LOCOMO CAFEの日報（オーナー・カフェ管理人）。
// 売れた商品の数を入力すると売上が自動で計算され、月ごとの売上合計も確認できる。
export default function CafeReports({ me }: { me: User }) {
  const [version, setVersion] = useState(0);
  void version;
  // 記入・編集・削除ができるのはカフェ管理人だけ。オーナーは閲覧のみ。
  const canEdit = me.role === "cafe_manager";
  const users = getUsers();
  const menu = getCafeMenuItems();
  const categories = getCafeExpenseItems();
  const products = getCafeProducts();

  // 日報を書けるのは、カフェの営業が登録されている日（今日まで）。
  // すでに日報がある日は、営業登録がなくても編集できるよう選択肢に含める。
  const today = todayStr();
  const reportByDate = new Map(getCafeReports().map((r) => [r.date, r]));
  const reportDates = new Set(reportByDate.keys());
  // 日付の選択肢に添える状態（レジの売上だけで、まだ何も記入していない日は区別する）
  const reportLabel = (d: string) => {
    const r = reportByDate.get(d);
    if (!r) return "";
    return r.fromRegister && !r.note && !(r.expenses ?? []).length ? "　レジ売上あり" : "　記入済み";
  };
  const selectableDates = [
    ...new Set([
      ...getCafeHours().map((c) => c.date).filter((d) => d <= today),
      ...reportDates,
    ]),
  ].sort((a, b) => (a < b ? 1 : -1));

  const [date, setDate] = useState(() =>
    selectableDates.includes(today) ? today : (selectableDates[0] ?? "")
  );
  // 数量は入力途中の文字列のまま持ち、保存・集計のときだけ数値にする
  const [qtys, setQtys] = useState<Record<string, string>>(() => {
    const d = selectableDates.includes(today) ? today : (selectableDates[0] ?? "");
    return qtysOf(d ? cafeReportOn(d) : null);
  });
  const [note, setNote] = useState(() => {
    const d = selectableDates.includes(today) ? today : (selectableDates[0] ?? "");
    return d ? (cafeReportOn(d)?.note ?? "") : "";
  });
  // 仕入れ・経費の入力行（金額は入力途中の文字列のまま持つ）
  const [expenseRows, setExpenseRows] = useState<ExpenseRow[]>(() => {
    const d = selectableDates.includes(today) ? today : (selectableDates[0] ?? "");
    return rowsFromExpenses(d ? cafeReportOn(d)?.expenses : undefined, getCafeExpenseItems());
  });
  // 発注商品の仕入れ数量（入力途中の文字列）と、単価未設定の商品の金額
  const [productQtys, setProductQtys] = useState<Record<string, string>>(() => {
    const d = selectableDates.includes(today) ? today : (selectableDates[0] ?? "");
    return qtysOfExpenses(d ? cafeReportOn(d)?.expenses : undefined);
  });
  const [productAmts, setProductAmts] = useState<Record<string, string>>(() => {
    const d = selectableDates.includes(today) ? today : (selectableDates[0] ?? "");
    return amtsOfExpenses(d ? cafeReportOn(d)?.expenses : undefined);
  });
  const [message, setMessage] = useState("");
  const [month, setMonth] = useState(todayStr().slice(0, 7));

  function refresh() {
    setVersion((v) => v + 1);
  }

  function qtysOf(r: CafeReport | null): Record<string, string> {
    return Object.fromEntries((r?.items ?? []).map((i) => [i.menuId, String(i.qty)]));
  }

  function qtysOfExpenses(list: CafeReport["expenses"]): Record<string, string> {
    return Object.fromEntries(
      (list ?? []).filter((e) => e.productId).map((e) => [e.productId!, String(e.qty ?? 0)])
    );
  }
  // 単価がなかった商品の金額は、保存した金額を入れ直す
  function amtsOfExpenses(list: CafeReport["expenses"]): Record<string, string> {
    return Object.fromEntries(
      (list ?? [])
        .filter((e) => e.productId && e.unitPrice === undefined)
        .map((e) => [e.productId!, String(e.amount)])
    );
  }

  // 日付を切り替えたら、その日の日報があれば入力欄に読み込む
  function loadDate(d: string) {
    const r = cafeReportOn(d);
    setDate(d);
    setQtys(qtysOf(r));
    setNote(r?.note ?? "");
    setExpenseRows(rowsFromExpenses(r?.expenses, categories));
    setProductQtys(qtysOfExpenses(r?.expenses));
    setProductAmts(amtsOfExpenses(r?.expenses));
    setMessage("");
  }

  const qtyOf = (id: string) => Math.max(0, Math.floor(Number(qtys[id]) || 0));

  // 入力欄の行：登録中の販売商品 ＋ すでに日報にあるが商品が削除された行。
  // 日報にある商品の価格は、保存時点の価格を使う（あとから価格を変えても過去の売上が動かない）。
  const saved = date ? cafeReportOn(date) : null;
  const savedById = new Map((saved?.items ?? []).map((i) => [i.menuId, i]));
  const rows = [
    ...menu.map((m) => ({
      id: m.id,
      name: plainName(m.name),
      label: m.name, // ボタンに出す名前（改行つき）
      price: savedById.get(m.id)?.price ?? m.price,
      // セットの中身も、保存済みの日報では保存時点のものを使う
      parts: savedById.has(m.id) ? savedById.get(m.id)!.parts : setParts(m, menu),
      removed: false,
      category: m.category,
    })),
    ...(saved?.items ?? [])
      .filter((i) => !menu.some((m) => m.id === i.menuId))
      .map((i) => ({
        id: i.menuId,
        name: i.name,
        label: i.name,
        price: i.price,
        parts: i.parts,
        removed: true,
        category: undefined,
      })),
  ];
  const rowGroups = groupByCategory(rows, (r) => r.category);
  // レジの記録がある日は、売れた商品と売上はレジの会計から自動で入る（手入力しない）
  const registerCount = date ? activeCafeSalesOn(date).length : 0;
  // 直近2か月より前の日は会計を読み込んでいないので、日報の印でも判定する
  const isRegisterDay = registerCount > 0 || !!(date && cafeReportOn(date)?.fromRegister);
  const total = isRegisterDay
    ? (saved?.sales ?? 0)
    : rows.reduce((sum, r) => sum + r.price * qtyOf(r.id), 0);

  // 仕入れの行（発注商品）。保存済みの日報にある商品は、保存時点の単価で表示する
  const pLines = productLines(products, saved?.expenses);
  const expenseTotal = productsTotal(pLines, productQtys, productAmts) + rowsTotal(expenseRows);

  const setQty = (id: string, next: QtyUpdate) => setQtys((cur) => applyQty(cur, id, next));

  function save() {
    if (!date) return alert("日付を選んでください");
    const items = rows
      .filter((r) => qtyOf(r.id) > 0)
      .map((r) => ({
        menuId: r.id,
        name: r.name,
        price: r.price,
        qty: qtyOf(r.id),
        ...(r.parts && { parts: r.parts }),
      }));
    const exp = expensesFromRows(expenseRows, categories);
    if (!exp.ok) return alert(exp.error);
    // 単価がない商品は、金額が入っていないと経費が0円になってしまうので確認する
    const missing = pLines.find(
      (l) => l.unitPrice === undefined && Number(productQtys[l.id]) > 0 && !(Number(productAmts[l.id]) > 0)
    );
    if (missing) return alert(`「${missing.name}」は単価が未設定です。金額を入力してください`);
    const expenses = [...productExpenses(pLines, productQtys, productAmts), ...exp.expenses];
    if (!isRegisterDay && items.length === 0 && expenses.length === 0 && !note.trim())
      return alert("売れた商品・経費・1日の様子のどれかを入力してください");
    const res = saveCafeReport({ userId: me.id, date, items, expenses, note });
    if (!res.ok) return alert(res.error);
    const { isNew } = res;
    if (isNew) {
      const owners = users.filter((u) => u.role === "owner").map((u) => u.id);
      const sales = total;
      sendPushToUsers(
        owners,
        "カフェの日報が届きました",
        `${me.name}さん: ${date.slice(5).replace("-", "/")}の売上 ${yen(sales)}`,
        "/"
      );
    }
    setMessage(isNew ? "日報を保存しました" : "日報を更新しました");
    refresh();
  }

  // ---- 月ごとの集計 ----
  const allReports = getCafeReports();
  const monthReports = allReports.filter((r) => r.date.startsWith(month));
  const monthTotals = totalsFor(allReports, month);
  const byItem = new Map<string, { name: string; qty: number; sales: number }>();
  for (const r of monthReports)
    for (const i of r.items) {
      // 同じ商品でも、種類や HOT / ICE が違えば別々に数える
      const key = countKey(i.menuId, i.name);
      const cur = byItem.get(key) ?? { name: i.name, qty: 0, sales: 0 };
      cur.qty += i.qty;
      cur.sales += i.price * i.qty;
      byItem.set(key, cur);
    }
  // 経費の内訳（項目名ごと）
  const byExpense = new Map<string, { name: string; amount: number; qty?: number; unit?: string }>();
  for (const r of monthReports)
    for (const e of r.expenses ?? []) {
      const key = e.productId ?? e.name;
      const cur = byExpense.get(key) ?? { name: e.name, amount: 0, qty: e.productId ? 0 : undefined, unit: e.unit };
      cur.amount += e.amount;
      if (e.productId) cur.qty = (cur.qty ?? 0) + (e.qty ?? 0);
      byExpense.set(key, cur);
    }
  const expenseBreakdown = [...byExpense.values()].sort((a, b) => b.amount - a.amount);
  // 直近6か月（選んでいる月まで）
  const sixMonths = [-5, -4, -3, -2, -1, 0].map((d) => totalsFor(allReports, shiftMonth(month, d)));
  const itemRanking = [...byItem.values()].sort((a, b) => b.qty - a.qty);
  const [my, mm] = month.split("-");
  const isCurrentMonth = month >= todayStr().slice(0, 7);

  return (
    <div className="requests-view">
      <div className="section-head">
        <h2>カフェ日報</h2>
        <p className="muted">
          {canEdit
            ? "売れた商品の数・仕入れや経費・1日の様子を記録します。売上と利益は自動で計算されます。"
            : "カフェ管理人が記入した日報を確認できます（閲覧のみ）。"}
        </p>
      </div>

      {/* 月ごとの収支 */}
      <div className="settings-card" style={{ marginBottom: 20 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <button className="ghost mini" onClick={() => setMonth(shiftMonth(month, -1))}>
            ‹
          </button>
          <h3 style={{ margin: 0 }}>
            {my}年{Number(mm)}月の収支
          </h3>
          <button
            className="ghost mini"
            disabled={isCurrentMonth}
            onClick={() => setMonth(shiftMonth(month, 1))}
          >
            ›
          </button>
        </div>
        <MonthSummary totals={monthTotals} breakdown={expenseBreakdown} />
        <SingleCounts items={monthReports.flatMap((r) => r.items)} />
        {itemRanking.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <strong className="small">商品別（売れた順）</strong>
            <div className="slot-list">
              {itemRanking.map((i) => (
                <div
                  key={i.name}
                  className="slot-row"
                  style={{ display: "flex", justifyContent: "space-between" }}
                >
                  <span>
                    {i.name} × {i.qty}
                  </span>
                  <span>{yen(i.sales)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 直近6か月の推移 */}
      <div className="settings-card" style={{ marginBottom: 20 }}>
        <h3 style={{ marginTop: 0 }}>直近6か月の売上・経費・利益</h3>
        <SixMonthChart months={sixMonths} selected={month} onSelect={setMonth} />
      </div>

      {/* 日報の入力（カフェ管理人のみ） */}
      {canEdit && selectableDates.length === 0 && (
        <p className="muted" style={{ marginBottom: 20 }}>
          日報を書けるのは、LOCOMO CAFEの営業が登録されている日か、レジの会計がある日です。
          カレンダーで営業時間を登録するか、レジで会計すると、その日の日報を書けます。
        </p>
      )}
      {canEdit && selectableDates.length > 0 && (
      <div className="event-form" style={{ marginBottom: 20 }}>
        <label>
          日付（カフェの営業日）
          <select value={date} onChange={(e) => loadDate(e.target.value)}>
            {selectableDates.map((d) => (
              <option key={d} value={d}>
                {dateLabel(d)}
                {reportLabel(d)}
              </option>
            ))}
          </select>
        </label>
        {/* その日のカレンダー登録（営業時間・メモ）。日報に一緒に保存される */}
        {(() => {
          const live = cafeHoursOn(date);
          return live ? (
            <HoursInfo openTime={live.openTime} closeTime={live.closeTime} note={live.note} />
          ) : (
            <HoursInfo openTime={saved?.openTime} closeTime={saved?.closeTime} note={saved?.hoursNote} />
          );
        })()}
        {saved && (!saved.fromRegister || saved.note || (saved.expenses ?? []).length > 0) && (
          <p className="muted small" style={{ margin: "0 0 6px" }}>
            この日の日報はすでにあります。保存すると上書きされます。
          </p>
        )}

        {isRegisterDay ? (
          <>
            <label style={{ marginTop: 6 }}>
              売れた商品（レジの会計{registerCount > 0 ? `${registerCount}件` : ""}から自動入力）
            </label>
            <div className="manage-grid">
              {mergeForDisplay(saved?.items ?? []).map((i, n) => (
                <div key={`${i.menuId}|${i.name}|${i.price}|${n}`} className="manage-tile">
                  <div className="manage-name">{i.name}</div>
                  <div className="manage-sub">
                    {i.qty}個・{yen(i.price * i.qty)}
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
          <label style={{ marginTop: 6 }}>売れた商品（＋／−で数を入力）</label>
          {rows.length === 0 ? (
            <p className="muted small">
              まだ販売商品が登録されていません。下の「販売商品の登録」から追加してください。
            </p>
          ) : (
            rowGroups.map((g) => (
              <div key={g.key}>
                {showCategoryHeadings(rowGroups) && <div className="menu-heading">{g.label}</div>}
                <div className="sold-grid">
                  {g.items.map((r) => (
                    <QtyTile
                      key={r.id}
                      className={tempClass(r.label)}
                      name={
                        <>
                          <MenuName name={r.label} />
                          {r.removed && <span className="tag muted"> 登録解除済み</span>}
                        </>
                      }
                      lines={[yen(r.price)]}
                      value={qtys[r.id] ?? ""}
                      unit="個"
                      onChange={(next) => setQty(r.id, next)}
                    />
                  ))}
                </div>
              </div>
            ))
          )}
          </>
        )}
        <p style={{ margin: "10px 0 0", fontWeight: 700 }}>この日の売上: {yen(total)}</p>

        <ExpenseEditor
          rows={expenseRows}
          onChange={setExpenseRows}
          categories={categories}
          lines={pLines}
          qtys={productQtys}
          amounts={productAmts}
          onQtyChange={(id, next) => setProductQtys((cur) => applyQty(cur, id, next))}
          onAmountChange={(id, v) => setProductAmts((cur) => ({ ...cur, [id]: v }))}
          onCategoriesChanged={refresh}
          orders={getCafeOrders().filter((o) => o.cafeDate === date && o.totalAmount !== undefined)}
        />
        <DayBalance sales={total} expense={expenseTotal} />

        <label style={{ marginTop: 10 }}>
          1日の様子
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={4}
            placeholder="例: 午前は落ち着いていて、昼から団体のお客様が来店。ラテがよく出ました。"
          />
        </label>
        {message && (
          <p className="muted small" style={{ color: "var(--success, #0f6b42)", margin: "6px 0 0" }}>
            ✓ {message}
          </p>
        )}
        <div className="form-actions">
          <button className="primary" onClick={save}>
            日報を保存
          </button>
        </div>
      </div>
      )}

      {/* 日報の一覧 */}
      <h3 className="req-section-title">
        {my}年{Number(mm)}月の日報
      </h3>
      {monthReports.length === 0 ? (
        <p className="muted">この月の日報はまだありません。</p>
      ) : (
        <div className="req-cards">
          {monthReports.map((r) => (
            <div key={r.id} className="req-card">
              <div className="req-card-head">
                <span className="req-date">{dateLabel(r.date)}</span>
                {r.fromRegister && <span className="tag">レジ集計</span>}
                <span className="req-status approved">売上 {yen(r.sales)}</span>
              </div>
              <div className="req-card-meta" style={{ fontWeight: 700 }}>
                経費 {yen(expenseOf(r))} ／{" "}
                <span style={{ color: profitColor(profitOf(r)) }}>
                  利益 {profitOf(r) < 0 ? "−" : ""}
                  {yen(Math.abs(profitOf(r)))}
                </span>
              </div>
              {(() => {
                // この機能の追加前に保存した日報は、カレンダーの登録を代わりに表示する
                const h = r.openTime || r.closeTime || r.hoursNote ? null : cafeHoursOn(r.date);
                return (
                  <HoursInfo
                    openTime={h ? h.openTime : r.openTime}
                    closeTime={h ? h.closeTime : r.closeTime}
                    note={h ? h.note : r.hoursNote}
                    compact
                  />
                );
              })()}
              {r.items.length > 0 && (
                <div className="req-card-meta">
                  {mergeForDisplay(r.items)
                    .map((i) => `${i.name} × ${i.qty}`)
                    .join("、")}
                  {hasSetParts(r.items) && (
                    <div>
                      単品の数:{" "}
                      {countSingles(r.items)
                        .map((c) => `${c.name} × ${c.qty}`)
                        .join("、")}
                    </div>
                  )}
                </div>
              )}
              {(r.expenses ?? []).length > 0 && (
                <div className="req-card-meta">
                  仕入れ・経費: {(r.expenses ?? []).map((e) => `${expenseLabel(e)} ${yen(e.amount)}`).join("、")}
                </div>
              )}
              {r.note && <div className="req-card-note">{r.note}</div>}
              <div className="req-card-meta">
                記入: {users.find((u) => u.id === r.userId)?.name ?? "不明"}（
                {new Date(r.updatedAt).toLocaleString("ja-JP", {
                  month: "numeric",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
                ）
              </div>
              {canEdit && (
                <div className="req-card-actions">
                  {/* レジの記録がある日の日報は、会計から作り直されるので削除しない */}
                  {activeCafeSalesOn(r.date).length === 0 && !r.fromRegister && (
                    <button
                      className="ghost danger"
                      onClick={() => {
                        if (confirm(`${dateLabel(r.date)}の日報を削除しますか？`)) {
                          deleteCafeReport(r.id);
                          refresh();
                        }
                      }}
                    >
                      削除
                    </button>
                  )}
                  <button
                    className="ghost"
                    onClick={() => {
                      loadDate(r.date);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                  >
                    編集
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {canEdit && <CafeMenuSettings menu={menu} onChange={refresh} />}
      {canEdit && <CafeExpenseSettings items={categories} onChange={refresh} />}
    </div>
  );
}

// 販売商品（メニュー）の登録・編集・削除
function CafeMenuSettings({ menu, onChange }: { menu: CafeMenuItem[]; onChange: () => void }) {
  const [editing, setEditing] = useState<CafeMenuItem | "new" | null>(null);

  return (
    <div className="settings-card" style={{ margin: "20px 0" }}>
      <h3>販売商品の登録</h3>
      <p className="muted small" style={{ marginTop: 0 }}>
        カフェで売っている商品を登録しておくと、日報で売れた数を入力できます。
        商品を削除したり価格を変えても、保存済みの日報の売上は変わりません。
        カテゴリーを選ぶと、レジと日報で分けて表示されます。
      </p>

      {menu.length === 0 ? (
        <p className="muted small">まだ商品が登録されていません。</p>
      ) : (
        groupByCategory(menu, (m) => m.category).map((g) => (
          <div key={g.key}>
            <div className="menu-heading">{g.label}</div>
            <div className="manage-grid">
              {g.items.map((m) => (
                <div key={m.id} className={`manage-tile ${tempClass(m.name)}`}>
                  <div className="manage-name">
                    <MenuName name={m.name} choose={asksTemperature(m, menu)} />
                  </div>
                  <div className="manage-sub">{yen(m.price)}</div>
                  {m.category !== "set" && (m.variants?.length ?? 0) > 0 && (
                    <div className="manage-sub">種類: {m.variants!.join("・")}</div>
                  )}
                  {m.category === "set" && (
                    <div className="manage-sub">
                      中身:{" "}
                      {setComponents(m, menu)
                        .map((c) => plainName(c.item.name) + (c.qty > 1 ? ` ×${c.qty}` : ""))
                        .join("、") || "未設定（編集で選べます）"}
                    </div>
                  )}
                  {/* 一覧からそのままカテゴリーを選べる */}
                  <select
                    className="manage-category"
                    value={m.category ?? ""}
                    aria-label={`${plainName(m.name)}のカテゴリー`}
                    onChange={(e) => {
                      updateCafeMenuItem(m.id, {
                        name: m.name,
                        price: m.price,
                        category: (e.target.value || undefined) as CafeMenuCategory | undefined,
                      });
                      onChange();
                    }}
                  >
                    <option value="">未分類</option>
                    {CAFE_MENU_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {CAFE_MENU_CATEGORY_LABEL[c]}
                      </option>
                    ))}
                  </select>
                  {/* ドリンクとセットは、一覧からそのまま切り替えられる（名前で温度が決まっている商品は除く） */}
                  {(m.category === "drink" || m.category === "set" || m.chooseTemp) &&
                    !parseMenuName(m.name).temp &&
                    !setComponents(m, menu).some((c) => c.item.chooseTemp) && (
                      <label className="manage-check">
                        <input
                          type="checkbox"
                          checked={!!m.chooseTemp}
                          onChange={(e) => {
                            updateCafeMenuItem(m.id, {
                              name: m.name,
                              price: m.price,
                              category: m.category,
                              chooseTemp: e.target.checked,
                            });
                            onChange();
                          }}
                        />
                        レジでHOT/ICEを選ぶ
                      </label>
                    )}
                  <div className="manage-actions">
                    <button className="ghost mini" onClick={() => setEditing(m)}>
                      編集
                    </button>
                    <button
                      className="ghost danger mini"
                      onClick={() => {
                        const sets = menu.filter((x) =>
                          setComponents(x, menu).some((c) => c.item.id === m.id)
                        );
                        const warn = sets.length
                          ? `\nセット「${sets.map((x) => plainName(x.name)).join("」「")}」の中身に使われています。削除すると中身から外れます。`
                          : "";
                        if (confirm(`販売商品「${plainName(m.name)}」を削除しますか？${warn}`)) {
                          deleteCafeMenuItem(m.id);
                          onChange();
                        }
                      }}
                    >
                      削除
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))
      )}

      {!editing && (
        <button className="ghost mini" onClick={() => setEditing("new")}>
          ＋ 商品を追加
        </button>
      )}
      {editing && (
        <EditModal
          title={editing === "new" ? "販売商品を追加" : "販売商品を編集"}
          onClose={() => setEditing(null)}
        >
          <CafeMenuEditor
            key={editing === "new" ? "new" : editing.id}
            value={editing === "new" ? null : editing}
            menu={menu}
            onCancel={() => setEditing(null)}
            onSave={() => {
              setEditing(null);
              onChange();
            }}
          />
        </EditModal>
      )}
    </div>
  );
}

function CafeMenuEditor({
  value,
  menu,
  onCancel,
  onSave,
}: {
  value: CafeMenuItem | null;
  menu: CafeMenuItem[];
  onCancel: () => void;
  onSave: () => void;
}) {
  const [name, setName] = useState(value?.name ?? "");
  const [chooseTemp, setChooseTemp] = useState(!!value?.chooseTemp);
  // 手入力しやすいよう文字列のまま保持し、保存時にだけ数値へ変換する
  const [price, setPrice] = useState(value ? String(value.price) : "");
  const [category, setCategory] = useState<CafeMenuCategory | undefined>(value?.category);
  // セットの中身：単品の商品ID → 数
  const [parts, setPartCounts] = useState<Record<string, number>>(() =>
    Object.fromEntries((value?.components ?? []).map((c) => [c.menuId, c.qty]))
  );
  const singles = menu.filter((m) => m.category !== "set" && m.id !== value?.id);
  const picked = singles.filter((m) => (parts[m.id] ?? 0) > 0);
  const setNeedsChoice = category === "set" && picked.some((m) => m.chooseTemp);
  const changePart = (id: string, delta: number) =>
    setPartCounts((cur) => ({ ...cur, [id]: Math.max(0, (cur[id] ?? 0) + delta) }));
  // 会計のときに選ぶ種類（セットは中身の商品の種類を使う）
  const [variants, setVariants] = useState<string[]>(value?.variants ?? []);
  const [variantInput, setVariantInput] = useState("");
  // 入力欄の文字を種類の一覧に足す（「、」で区切るとまとめて足せる）
  function addedVariants(): string[] {
    const typed = variantInput
      .split(/[、,]/)
      .map((v) => v.replace(/[（）()]/g, "").trim())
      .filter(Boolean);
    return [...new Set([...variants, ...typed])];
  }
  function addVariant() {
    setVariants(addedVariants());
    setVariantInput("");
  }
  // レジで選ぶ商品は、名前の（HOT）（ICE）を外す
  const fullName = chooseTemp ? parseMenuName(name).base : name.trim();

  function save() {
    if (!parseMenuName(fullName).base) return alert("商品名を入力してください");
    const p = Number(price);
    if (price.trim() === "" || !Number.isFinite(p) || p < 0)
      return alert("価格は0以上の数字で入力してください");
    const components =
      category === "set" ? picked.map((m) => ({ menuId: m.id, qty: parts[m.id] })) : [];
    const input = {
      name: fullName,
      price: Math.round(p),
      category,
      chooseTemp,
      components,
      // 追加ボタンを押し忘れた入力も保存する
      variants: category === "set" ? [] : addedVariants(),
    };
    if (value) updateCafeMenuItem(value.id, input);
    else addCafeMenuItem(input);
    onSave();
  }

  return (
    <div className="event-form">
      <label>
        商品名（改行するとボタンでその位置で折り返します）
        <textarea
          rows={2}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={"例: 石炭\nシュークリーム"}
          autoFocus
        />
      </label>
      <label>カテゴリー（もう一度押すと未分類）</label>
      <div className="slot-picker" style={{ marginBottom: 10 }}>
        {CAFE_MENU_CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            className={`slot-btn ${category === c ? "on" : ""}`}
            aria-pressed={category === c}
            onClick={() => {
              const next = category === c ? undefined : c;
              setCategory(next);
              if (next === "food") setChooseTemp(false);
            }}
          >
            {CAFE_MENU_CATEGORY_LABEL[c]}
          </button>
        ))}
      </div>
      {category !== "set" && (
        <>
          <label>種類の選択（任意・例: リンゴ、オレンジ、ブドウ）</label>
          {variants.length > 0 && (
            <div className="search-chips variant-chips">
              {variants.map((v) => (
                <button
                  key={v}
                  type="button"
                  className="pick on"
                  aria-label={`${v}を削除`}
                  onClick={() => setVariants(variants.filter((x) => x !== v))}
                >
                  {v} ✕
                </button>
              ))}
            </div>
          )}
          <div className="expense-edit" style={{ marginBottom: 4 }}>
            <input
              value={variantInput}
              onChange={(e) => setVariantInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) addVariant();
              }}
              placeholder="種類の名前"
              aria-label="種類の名前"
            />
            <button type="button" className="ghost mini" onClick={addVariant}>
              ＋ 追加
            </button>
          </div>
          <p className="muted small" style={{ marginTop: 0 }}>
            入れると、レジでこの商品を押したときに選びます。値段はどれも同じです。
          </p>
        </>
      )}
      {category === "set" && (
        <>
          <label>セットの中身（単品の商品をタップして選ぶ）</label>
          {singles.length === 0 ? (
            <p className="muted small">先に単品の商品を登録してください。</p>
          ) : (
            <>
              <div className="search-chips set-chips">
                {singles.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`pick ${(parts[m.id] ?? 0) > 0 ? "on" : ""}`}
                    aria-pressed={(parts[m.id] ?? 0) > 0}
                    onClick={() =>
                      setPartCounts((cur) => ({ ...cur, [m.id]: (cur[m.id] ?? 0) > 0 ? 0 : 1 }))
                    }
                  >
                    {plainName(m.name)}
                  </button>
                ))}
              </div>
              {picked.map((m) => (
                <div key={m.id} className="reg-line set-line">
                  <span className="reg-line-name">{plainName(m.name)}</span>
                  <button
                    type="button"
                    onClick={() => changePart(m.id, -1)}
                    aria-label={`${plainName(m.name)}を減らす`}
                  >
                    −
                  </button>
                  <span className="reg-line-qty">{parts[m.id]}</span>
                  <button
                    type="button"
                    onClick={() => changePart(m.id, 1)}
                    aria-label={`${plainName(m.name)}を増やす`}
                  >
                    ＋
                  </button>
                </div>
              ))}
              <p className="muted small">
                このセットが売れると、選んだ単品の数にも数えます（売上の金額はセットの価格です）。
              </p>
              {picked.some((m) => (m.variants?.length ?? 0) > 0) && (
                <p className="muted small" style={{ marginTop: 0 }}>
                  中に種類を選ぶ商品があるので、レジでこのセットを押すと種類を選びます。
                </p>
              )}
              {setNeedsChoice && (
                <p className="muted small" style={{ marginTop: 0 }}>
                  中に HOT / ICE を選ぶドリンクがあるので、レジでこのセットを押すと選びます。
                </p>
              )}
            </>
          )}
        </>
      )}
      {(category !== "food" || chooseTemp) && !setNeedsChoice && (
        <>
          <label>レジで HOT / ICE を選べるようにする</label>
          <div className="slot-picker" style={{ marginBottom: 10 }}>
            {[
              { value: true, label: "選べるようにする" },
              { value: false, label: "しない" },
            ].map((o) => (
              <button
                key={o.label}
                type="button"
                className={`slot-btn ${chooseTemp === o.value ? "on" : ""}`}
                aria-pressed={chooseTemp === o.value}
                onClick={() => setChooseTemp(o.value)}
              >
                {o.label}
              </button>
            ))}
          </div>
          {chooseTemp && parseMenuName(name).temp && (
            <p className="muted small" style={{ marginTop: 0 }}>
              レジで選ぶため、商品名の（HOT）（ICE）は外して保存します。
            </p>
          )}
        </>
      )}
      <label>
        販売価格（円）
        <input
          type="number"
          min={0}
          inputMode="numeric"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          placeholder="例: 550"
        />
      </label>
      {parseMenuName(fullName).base && (
        <>
          <label>レジのボタンの見え方</label>
          <div className={`reg-item preview ${tempClass(fullName)}`}>
            <span className="reg-item-name">
              <MenuName
                name={fullName}
                choose={chooseTemp || setNeedsChoice}
                pick={
                  category === "set"
                    ? picked.some((m) => (m.variants?.length ?? 0) > 0)
                    : addedVariants().length > 0
                }
              />
            </span>
            <span className="reg-item-price">{yen(Number(price) || 0)}</span>
          </div>
        </>
      )}
      <div className="form-actions">
        <button className="ghost" onClick={onCancel}>
          キャンセル
        </button>
        <button className="primary" onClick={save}>
          保存
        </button>
      </div>
    </div>
  );
}
