import {
  CAFE_MENU_CATEGORIES,
  CAFE_MENU_CATEGORY_LABEL,
  type CafeMenuCategory,
  type CafeMenuItem,
  type CafeReportItem,
  type CafeSetPart,
} from "../types";

export type MenuGroupKey = CafeMenuCategory | "none";

export interface MenuGroup<T> {
  key: MenuGroupKey;
  label: string;
  items: T[];
}

// 商品をカテゴリー順（ドリンク → フード → セットメニュー → 未分類）にまとめる。商品がないカテゴリーは出さない。
export function groupByCategory<T>(
  items: T[],
  categoryOf: (item: T) => CafeMenuCategory | undefined
): MenuGroup<T>[] {
  const groups: MenuGroup<T>[] = [
    ...CAFE_MENU_CATEGORIES.map((c) => ({
      key: c as MenuGroupKey,
      label: CAFE_MENU_CATEGORY_LABEL[c],
      items: items.filter((i) => categoryOf(i) === c),
    })),
    { key: "none" as const, label: "未分類", items: items.filter((i) => !categoryOf(i)) },
  ];
  return groups.filter((g) => g.items.length > 0);
}

// どの商品にもカテゴリーが付いていないうちは、見出しを出さない（今までどおりの表示）
export const showCategoryHeadings = <T,>(groups: MenuGroup<T>[]): boolean =>
  groups.some((g) => g.key !== "none");

// ---- 商品名の表示（HOT / ICE と改行） ----
// 温度は商品名の末尾の「（HOT）」「（ICE）」で表す（日報や会計の履歴にも名前のまま残る）。
// 商品名の改行は、レジや日報のボタンで折り返す位置。会計や日報に記録する名前には含めない。
export type Temperature = "HOT" | "ICE";
export const TEMPERATURES: Temperature[] = ["HOT", "ICE"];

const TEMP_SUFFIX = /\s*[（(]\s*(hot|ice|ホット|アイス)\s*[）)]\s*$/i;

export function parseMenuName(name: string): { base: string; temp?: Temperature } {
  const m = name.match(TEMP_SUFFIX);
  if (!m) return { base: name.trim() };
  const word = m[1].toLowerCase();
  return {
    base: name.slice(0, m.index).trim(),
    temp: word === "hot" || word === "ホット" ? "HOT" : "ICE",
  };
}

export const composeMenuName = (name: string, temp?: Temperature): string =>
  temp ? `${parseMenuName(name).base}（${temp}）` : name.trim();

// 1行の名前（記録・一覧の文章用）
export const plainName = (name: string): string => name.replace(/\s*\n\s*/g, "");

// 温度ごとの色分け用のクラス名
export function tempClass(name: string): string {
  const { temp } = parseMenuName(name);
  return temp ? `temp-${temp.toLowerCase()}` : "";
}

// ---- セットメニューの中身 ----
// セットの中身のうち、今も登録されている単品
export function setComponents(
  set: CafeMenuItem,
  menu: CafeMenuItem[]
): { item: CafeMenuItem; qty: number }[] {
  if (set.category !== "set") return [];
  return (set.components ?? []).flatMap((c) => {
    const item = menu.find((m) => m.id === c.menuId);
    return item && c.qty > 0 ? [{ item, qty: c.qty }] : [];
  });
}

// 会計のときに HOT / ICE を選ぶ商品。セットは、中に選ぶドリンクがあれば選ぶ。
// 商品名で温度が決まっている場合は聞かない。
export function asksTemperature(m: CafeMenuItem, menu: CafeMenuItem[]): boolean {
  if (parseMenuName(m.name).temp) return false;
  return !!m.chooseTemp || setComponents(m, menu).some((c) => c.item.chooseTemp);
}

// ---- 種類（リンゴ・オレンジなど） ----
// 名前は「カクテルジュース（リンゴ）」、HOT / ICE もある場合は「コーヒー（濃いめ）（HOT）」の順にする
export function composeItemName(name: string, variants: string[], temp?: Temperature): string {
  const base = plainName(name);
  if (variants.length === 0) return temp ? composeMenuName(base, temp) : base;
  // 名前に（HOT）などがある商品は、種類をその前に入れる
  const own = parseMenuName(base);
  // 同じ種類が複数あれば「ブドウ×2」とまとめる
  const counts = new Map<string, number>();
  for (const v of variants) counts.set(v, (counts.get(v) ?? 0) + 1);
  const label = [...counts].map(([v, n]) => (n > 1 ? `${v}×${n}` : v)).join("・");
  const withVariant = `${own.base}（${label}）`;
  const t = temp ?? own.temp;
  return t ? composeMenuName(withVariant, t) : withVariant;
}

// 会計のときに順番に聞くこと
export interface ChoiceStep {
  key: string; // "self" または "中身の商品ID#何個目"
  componentId?: string; // セットの中身の種類を選ぶ場合
  title: string;
  options: string[];
  isTemperature?: boolean;
}

export function choiceSteps(m: CafeMenuItem, menu: CafeMenuItem[]): ChoiceStep[] {
  const steps: ChoiceStep[] = [];
  if (m.variants?.length)
    steps.push({ key: "self", title: plainName(m.name), options: m.variants });
  for (const { item, qty } of setComponents(m, menu)) {
    if (!item.variants?.length) continue;
    // 同じ商品が2個以上入るセットは、1個ずつ選ぶ
    for (let n = 1; n <= qty; n++)
      steps.push({
        key: `${item.id}#${n}`,
        componentId: item.id,
        title: qty > 1 ? `${plainName(item.name)}（${n}個目）` : plainName(item.name),
        options: item.variants,
      });
  }
  if (asksTemperature(m, menu))
    steps.push({ key: "temp", title: "HOT / ICE", options: [...TEMPERATURES], isTemperature: true });
  return steps;
}

// 売れたときに記録するセットの中身。選んだ温度は中のドリンクに、選んだ種類は中の商品に反映する
// （HOT と ICE を別々の商品にしている場合は、選んだ温度のほうの商品として数える）。
export function setParts(
  set: CafeMenuItem,
  menu: CafeMenuItem[],
  temp?: Temperature,
  chosen: Record<string, string[]> = {} // 中身の商品ID → 選んだ種類（1個ずつ）
): CafeSetPart[] | undefined {
  const parts = setComponents(set, menu).flatMap(({ item, qty }) => {
    let menuId = item.id;
    let name = plainName(item.name);
    let partTemp: Temperature | undefined;
    if (temp) {
      const own = parseMenuName(name);
      if (own.temp && own.temp !== temp) {
        const sibling = menu.find((x) => {
          const other = parseMenuName(plainName(x.name));
          return other.temp === temp && other.base === own.base;
        });
        if (sibling) menuId = sibling.id;
        name = own.base;
        partTemp = temp;
      } else if (!own.temp && item.chooseTemp) {
        partTemp = temp;
      }
    }
    const picks = chosen[item.id] ?? [];
    if (picks.length === 0) return [{ menuId, name: composeItemName(name, [], partTemp), qty }];
    // 種類ごとにまとめる（リンゴ2個なら1行で数2）
    const counts = new Map<string, number>();
    for (const v of picks) counts.set(v, (counts.get(v) ?? 0) + 1);
    return [...counts].map(([v, n]) => ({ menuId, name: composeItemName(name, [v], partTemp), qty: n }));
  });
  return parts.length > 0 ? parts : undefined;
}

// 商品を数えるときのキー。同じ商品でも、種類や HOT / ICE が違えば別々に数える
export function countKey(menuId: string, name: string): string {
  const suffix = name.match(/(?:[（(][^（）()]*[）)]\s*)+$/)?.[0] ?? "";
  const normalized = suffix
    .replace(/ホット|hot/gi, "HOT")
    .replace(/アイス|ice/gi, "ICE")
    .replace(/\s/g, "")
    .replace(/\(/g, "（")
    .replace(/\)/g, "）");
  return `${menuId}|${normalized}`;
}

// 一覧に出すときは、名前と値段が同じ行をまとめる（セットは中身の種類が違っても1行にする）
export function mergeForDisplay(items: CafeReportItem[]): CafeReportItem[] {
  const map = new Map<string, CafeReportItem>();
  for (const i of items) {
    const key = `${i.menuId}|${i.name}|${i.price}`;
    const cur = map.get(key);
    if (cur) cur.qty += i.qty;
    else map.set(key, { menuId: i.menuId, name: i.name, price: i.price, qty: i.qty });
  }
  return [...map.values()];
}

// ---- 選んだ内容から、注文や日報の1行を作る ----
export interface Choice {
  id: string; // 商品ID
  variant?: string; // 選んだ種類
  temp?: Temperature;
  parts?: Record<string, string[]>; // セットの中身ごとに選んだ種類
}

export function lineFromChoice(
  m: CafeMenuItem,
  menu: CafeMenuItem[],
  choice: Choice
): Omit<CafeReportItem, "qty"> {
  // 同じ組み合わせは同じ名前・中身になるように、順番をそろえる
  const chosen = Object.fromEntries(
    Object.keys(choice.parts ?? {})
      .sort()
      .map((k) => [k, [...choice.parts![k]].sort()])
  );
  const parts = setParts(m, menu, choice.temp, chosen);
  // セットで選んだ種類は、名前にも出して見分けられるようにする
  const picked = choice.variant ? [choice.variant] : Object.values(chosen).flat();
  return {
    menuId: m.id,
    name: composeItemName(m.name, picked, choice.temp),
    price: m.price,
    ...(parts && { parts }),
  };
}

// 同じ商品・同じ選択の行を見分けるキー
export const lineKey = (i: Pick<CafeReportItem, "menuId" | "name" | "parts">): string =>
  JSON.stringify([i.menuId, i.name, i.parts ?? null]);

// 行の名前から、選んだ内容だけを取り出す（「コーヒー（HOT）」→「HOT」）
export function optionLabel(lineName: string, productName: string): string {
  const base = parseMenuName(plainName(productName)).base;
  if (!lineName.startsWith(base)) return lineName;
  const label = lineName
    .slice(base.length)
    .trim()
    .replace(/^[（(]|[）)]$/g, "")
    .replace(/[）)]\s*[（(]/g, " / ");
  return label || "指定なし";
}

export interface SingleCount {
  key: string;
  name: string;
  qty: number; // 単品で売れた数 ＋ セットの中で出た数
  fromSet: number; // うちセットの中で出た数
}

// 単品ごとの数。セットは中身の単品として数える（金額はセットの売上に含まれるので数えない）。
export function countSingles(items: CafeReportItem[]): SingleCount[] {
  const map = new Map<string, SingleCount>();
  const add = (menuId: string, name: string, qty: number, inSet: boolean) => {
    const key = countKey(menuId, name);
    const cur = map.get(key) ?? { key, name, qty: 0, fromSet: 0 };
    cur.qty += qty;
    if (inSet) cur.fromSet += qty;
    map.set(key, cur);
  };
  for (const i of items) {
    if (i.parts?.length) for (const part of i.parts) add(part.menuId, part.name, part.qty * i.qty, true);
    else add(i.menuId, i.name, i.qty, false);
  }
  return [...map.values()].sort((a, b) => b.qty - a.qty);
}

export const hasSetParts = (items: CafeReportItem[]): boolean =>
  items.some((i) => i.parts?.length);
