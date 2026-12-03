import type { CafeSale } from "../types";

// 注文票まわりの計算（作った数・まだ作っていないものの集計）

// 明細 n の「作った」数（注文の数を超えない）
export const madeOf = (s: CafeSale, n: number): number =>
  Math.min(s.items[n].qty, Math.max(0, s.prepared?.[n] ?? 0));

export const ticketMade = (s: CafeSale): boolean =>
  s.items.every((i, n) => madeOf(s, n) >= i.qty);

// まだ作っていない点数
export const remainingCount = (s: CafeSale): number =>
  s.items.reduce((sum, i, n) => sum + i.qty - madeOf(s, n), 0);

// 未完成の注文をまとめた「いま作るもの」。セットは中身の単品にして数える。
export function remainingToMake(tickets: CafeSale[]): { name: string; qty: number }[] {
  const map = new Map<string, number>();
  const add = (name: string, qty: number) => map.set(name, (map.get(name) ?? 0) + qty);
  for (const s of tickets) {
    s.items.forEach((i, n) => {
      const left = i.qty - madeOf(s, n);
      if (left <= 0) return;
      if (i.parts?.length) for (const p of i.parts) add(p.name, p.qty * left);
      else add(i.name, left);
    });
  }
  return [...map].map(([name, qty]) => ({ name, qty })).sort((a, b) => b.qty - a.qty);
}
