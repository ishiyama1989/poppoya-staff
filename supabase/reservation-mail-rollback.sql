-- ============================================================================
-- 予約メール連携の「元に戻す」SQL
--
-- 追加したトリガー・テーブル・列だけを取り除きます。
-- 手入力の予約（既存の予約）の内容は変わりません。
-- ※ メール連携で作られた予約の行そのものは消しません（残したまま、追加列だけ外れます）。
--   メール連携で作られた予約も完全に取り除きたい場合は、先に下の「任意」を手動で実行してください。
-- ============================================================================

drop trigger if exists trg_protect_mail_reservation on reservations;
drop function if exists protect_mail_reservation();

drop table if exists reservation_history;
drop table if exists mail_rules;
drop table if exists mail_import_log;
drop table if exists mail_import_settings;

drop index if exists reservations_ext_key;
alter table reservations
  drop column if exists mail_managed,
  drop column if exists ext_site,
  drop column if exists ext_booking_no,
  drop column if exists guest_kana,
  drop column if exists plan_name,
  drop column if exists total_amount,
  drop column if exists mail_note,
  drop column if exists children_total,
  drop column if exists unconfirmed,
  drop column if exists needs_review,
  drop column if exists review_reason,
  drop column if exists mail_sent_at,
  drop column if exists cancelled_at;

-- 任意: メール連携で作られた予約を取り除く場合（rollback の前に実行。実行前に必ず件数を確認すること）
--   select count(*) from reservations where mail_managed;
--   delete from reservations where mail_managed;

-- 予約データ全体を元に戻したい場合は、バックアップ reservations_backup_20261210 から復元できます:
--   insert into reservations select * from reservations_backup_20261210
--     on conflict (id) do nothing;
