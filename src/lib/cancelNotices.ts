// 予約キャンセルで「シフトがなくなりました」の通知（shift_cancel_notices）
// ・スタッフは自分宛ての通知だけ、管理者は全員分を読める（DB側のRLSで制限）
// ・スタッフは「承認」ボタンで承認済みにできる（ack_shift_cancel_notice 関数）
// ・テーブルが未作成でも（SQL実行前でも）アプリは今までどおり動く（通知なし扱い）
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";

export interface CancelNotice {
  id: string;
  userId: string;
  shiftDate: string; // YYYY-MM-DD
  title: string;
  start: string;
  end: string;
  createdAt: string;
  ackedAt: string | null;
  adminRemindedAt: string | null;
}

interface Row {
  id: string;
  user_id: string;
  shift_date: string;
  shift_title: string;
  start_time: string | null;
  end_time: string | null;
  created_at: string;
  acked_at: string | null;
  admin_reminded_at: string | null;
}

export async function fetchCancelNotices(): Promise<CancelNotice[]> {
  const { data, error } = await supabase
    .from("shift_cancel_notices")
    .select("id,user_id,shift_date,shift_title,start_time,end_time,created_at,acked_at,admin_reminded_at")
    .order("shift_date", { ascending: true })
    .limit(500);
  if (error || !data) return [];
  return (data as Row[]).map((r) => ({
    id: r.id,
    userId: r.user_id,
    shiftDate: r.shift_date,
    title: r.shift_title,
    start: r.start_time ?? "",
    end: r.end_time ?? "",
    createdAt: r.created_at,
    ackedAt: r.acked_at,
    adminRemindedAt: r.admin_reminded_at,
  }));
}

/** 承認する（自分宛ての通知だけ。DB側の関数が本人確認をする） */
export async function ackCancelNotice(id: string): Promise<boolean> {
  const { error } = await supabase.rpc("ack_shift_cancel_notice", { p_id: id });
  return !error;
}

/** 通知を読み込む。60秒ごと・画面に戻ったときに自動で更新する */
export function useCancelNotices(enabled: boolean): { notices: CancelNotice[]; reload: () => void } {
  const [notices, setNotices] = useState<CancelNotice[]>([]);
  const reload = useCallback(() => {
    fetchCancelNotices().then(setNotices);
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
  return { notices, reload };
}
