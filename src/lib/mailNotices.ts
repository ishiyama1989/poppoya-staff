// 予約メール連携のお知らせ（トップページ用・オーナーだけ）
// ・要確認：部屋・プラン・予約元の表記が未確認、手入力の予約との照合が必要、など（mail_import_log の result=review）
// ・新しい予約：メールから自動登録された予約で、まだ「確認した」を押していないもの（result=created）
// ・DB側のRLSでオーナーだけが読める。テーブルが未作成でも（SQL実行前でも）アプリは今までどおり動く（お知らせなし扱い）
// ・新しい予約が入ったときは、開きっぱなしの画面でも見えるように、予約の一覧を読み込み直す
import { useCallback, useEffect, useRef, useState } from "react";
import { reloadReservations, supabase } from "./supabase";
import { getReservations } from "../store";

export interface MailNotice {
  id: string;
  kind: string | null; // new / cancel / change / unknown
  result: "created" | "review";
  site: string | null;
  bookingNo: string | null;
  reservationId: string | null;
  detail: string | null;
  createdAt: string;
}

interface Row {
  id: string;
  kind: string | null;
  result: "created" | "review";
  ext_site: string | null;
  ext_booking_no: string | null;
  reservation_id: string | null;
  detail: string | null;
  created_at: string;
}

const NEW_RESERVATION_DAYS = 14; // 確認されないまま残る「新しい予約」は、この日数だけ表示する

export async function fetchMailNotices(): Promise<MailNotice[]> {
  const since = new Date(Date.now() - NEW_RESERVATION_DAYS * 24 * 3600 * 1000).toISOString();
  const { data, error } = await supabase
    .from("mail_import_log")
    .select("id,kind,result,ext_site,ext_booking_no,reservation_id,detail,created_at")
    .in("result", ["created", "review"])
    .eq("resolved", false)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error || !data) return [];
  return (data as Row[]).map((r) => ({
    id: r.id,
    kind: r.kind,
    result: r.result,
    site: r.ext_site,
    bookingNo: r.ext_booking_no,
    reservationId: r.reservation_id,
    detail: r.detail,
    createdAt: r.created_at,
  }));
}

/** 「確認した」にする（オーナーだけ。DB側のRLSで制限） */
export async function resolveMailNotices(ids: string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  const { error } = await supabase.from("mail_import_log").update({ resolved: true }).in("id", ids);
  return !error;
}

/**
 * お知らせを読み込む。60秒ごと・画面に戻ったときに自動で更新する。
 * 手元の予約にない新しい予約があれば、予約の一覧を読み込み直し、reservationsVersion を増やす
 * （画面側はこの値が変わったら、予約の表示を作り直す）。
 */
export function useMailNotices(enabled: boolean): {
  notices: MailNotice[];
  reservationsVersion: number;
  reload: () => void;
} {
  const [notices, setNotices] = useState<MailNotice[]>([]);
  const [reservationsVersion, setVersion] = useState(0);
  const running = useRef(false);

  const reload = useCallback(() => {
    if (running.current) return;
    running.current = true;
    (async () => {
      try {
        const list = await fetchMailNotices();
        setNotices(list);
        const have = new Set(getReservations().map((r) => r.id));
        const missing = list.some((n) => n.result === "created" && n.reservationId && !have.has(n.reservationId));
        if (missing && (await reloadReservations())) setVersion((v) => v + 1);
      } finally {
        running.current = false;
      }
    })();
  }, []);

  useEffect(() => {
    if (!enabled) return;
    reload();
    const timer = setInterval(reload, 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, reload]);

  return { notices, reservationsVersion, reload };
}
