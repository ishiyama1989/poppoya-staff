import { CAFE_MENU_CATEGORIES, CAFE_MENU_CATEGORY_LABEL, type CafeMenuCategory } from "../types";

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
