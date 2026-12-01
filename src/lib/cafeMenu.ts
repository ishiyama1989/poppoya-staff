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

// 売れたときに記録するセットの中身。選んだ温度は中のドリンクに反映する
// （HOT と ICE を別々の商品にしている場合は、選んだ温度のほうの商品として数える）。
export function setParts(
  set: CafeMenuItem,
  menu: CafeMenuItem[],
  temp?: Temperature
): CafeSetPart[] | undefined {
  const parts = setComponents(set, menu).map(({ item, qty }) => {
    let menuId = item.id;
    let name = plainName(item.name);
    if (temp) {
      const own = parseMenuName(name);
      if (own.temp && own.temp !== temp) {
        const sibling = menu.find((x) => {
          const other = parseMenuName(plainName(x.name));
          return other.temp === temp && other.base === own.base;
        });
        if (sibling) menuId = sibling.id;
        name = composeMenuName(own.base, temp);
      } else if (!own.temp && item.chooseTemp) {
        name = composeMenuName(name, temp);
      }
    }
    return { menuId, name, qty };
  });
  return parts.length > 0 ? parts : undefined;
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
    const key = `${menuId}|${parseMenuName(name).temp ?? ""}`;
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
