-- シフトキャンセル通知の「元に戻す」SQL（通知用のテーブルと関数だけを取り除きます）
-- 予約・シフト・勤怠のデータには影響しません。
drop function if exists ack_shift_cancel_notice(uuid);
drop table if exists shift_cancel_notices;
