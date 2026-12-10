-- ============================================================================
-- 予約メール連携（ねっぱん！）用のデータベース拡張
--
-- ■ 方針
--   ・既存のテーブル・行・列は一切変更・削除しません（「追加」だけ）。
--   ・何度実行しても同じ結果になります（if not exists / or replace）。
--   ・勤怠・シフト・打刻などのテーブルには触れません。
--   ・自動同期の初期状態は OFF（mode = 'off'）です。
--
-- ■ 実行手順（Supabase ダッシュボード → SQL Editor に貼り付けて Run）
--   1. 先に「バックアップ」の節（①）だけを実行する（予約データのコピーを作る）
--   2. ②以降をまとめて実行する
--   3. 戻したいときは reservation-mail-rollback.sql を実行する
-- ============================================================================

-- ① バックアップ（予約テーブルの丸ごとコピー。既存データはそのまま）
create table if not exists reservations_backup_20261210 as
  select * from reservations;
-- コピーは外部から読めないようにする（ポリシーなし＝誰も読めない。管理者はSQL Editorから参照）
alter table reservations_backup_20261210 enable row level security;

-- ② reservations に列を追加（すべて null 許容 or 既定値あり。既存の行は変わりません）
alter table reservations
  add column if not exists mail_managed boolean not null default false,  -- メール連携で作られた予約か
  add column if not exists ext_site text,           -- 予約サイト（メール上の表記を正規化したもの）
  add column if not exists ext_booking_no text,     -- 外部予約番号（大文字小文字そのまま）
  add column if not exists guest_kana text,         -- 宿泊者氏名のフリガナ
  add column if not exists plan_name text,          -- プラン名の原文
  add column if not exists total_amount integer,    -- メール記載の合計金額（現地支払額ではない）
  add column if not exists mail_note text,          -- メール由来の備考（スタッフのメモ note とは別）
  add column if not exists children_total integer,  -- 子供の合計（就学児・幼児の内訳が不明なとき）
  add column if not exists unconfirmed jsonb not null default '[]', -- 未確認の項目名 ['pastStayCount','paymentMethod',...]
  add column if not exists needs_review boolean not null default false, -- 要確認
  add column if not exists review_reason text,
  add column if not exists mail_sent_at timestamptz, -- 最後に反映したメールの送信日時（新旧判定用）
  add column if not exists cancelled_at timestamptz;

-- 同じ予約サイト＋予約番号の二重登録を防ぐ（手入力など ext_* が空の予約は対象外）
create unique index if not exists reservations_ext_key
  on reservations (org_id, ext_site, ext_booking_no)
  where ext_site is not null and ext_booking_no is not null;

-- ③ 連携の設定・状態（1組織1行）
create table if not exists mail_import_settings (
  org_id uuid primary key references organizations(id) on delete cascade,
  mode text not null default 'off' check (mode in ('off', 'dryrun', 'on')),
  start_at timestamptz,                -- この日時以降に届いたメールだけ取り込む（未設定のうちは本番登録しない）
  test_booking_nos jsonb not null default '["RYa0nuddsk","6LAWG9KU","8TAVN4F9"]', -- 開発テスト用の予約番号（登録しない）
  sync_requested_at timestamptz,       -- 「今すぐ同期」が押された時刻
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_status text,                    -- ok / error など
  last_message text,                   -- 個人情報を含めない短い説明
  updated_at timestamptz not null default now()
);

-- ④ 取り込み履歴（メール1通につき1行。Gmailのメッセージ番号で二重処理を防ぐ）
create table if not exists mail_import_log (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  gmail_message_id text not null,
  kind text,                -- new / cancel / change / unknown
  result text not null,     -- processing / created / cancelled / cancelled_early / duplicate / stale / test / review / error / dryrun / skipped
  ext_site text,
  ext_booking_no text,
  reservation_id text,
  mail_sent_at timestamptz,
  detail text,              -- 短い説明（個人情報は入れない）
  meta jsonb,               -- 突合候補のIDなど
  parsed jsonb,             -- 解析結果（ドライラン確認用）
  raw_body text,            -- 要確認・エラーのときだけ保存（再処理用）
  resolved boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, gmail_message_id)
);
create index if not exists mail_import_log_recent on mail_import_log (org_id, created_at desc);

-- ⑤ 予約元・部屋・プランの変換ルール（管理者が画面から追加する）
create table if not exists mail_rules (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  kind text not null check (kind in ('source', 'room', 'plan')),
  pattern text not null,     -- メール上の表記（正規化後にこの文字列を含めば一致）
  value text not null,       -- source: rakuten等 / room: トレインルーム等 / plan: 予約プランの名前
  created_at timestamptz not null default now(),
  unique (org_id, kind, pattern)
);

-- ⑥ 予約の変更履歴
create table if not exists reservation_history (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  reservation_id text not null,
  at timestamptz not null default now(),
  kind text not null,        -- created / cancelled / review / note
  summary text not null,
  mail_message_id text
);
create index if not exists reservation_history_res on reservation_history (reservation_id, at desc);

-- ⑦ アクセス制限（RLS）。メール連携の書き込みはAPIがservice roleで行う（RLSをバイパス）
alter table mail_import_settings enable row level security;
alter table mail_import_log enable row level security;
alter table mail_rules enable row level security;
alter table reservation_history enable row level security;

drop policy if exists mis_sel on mail_import_settings;
drop policy if exists mis_upd on mail_import_settings;
create policy mis_sel on mail_import_settings for select using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
);
create policy mis_upd on mail_import_settings for update using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
) with check (org_id = auth_org_id());

drop policy if exists mil_sel on mail_import_log;
drop policy if exists mil_upd on mail_import_log;
create policy mil_sel on mail_import_log for select using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
);
create policy mil_upd on mail_import_log for update using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
) with check (org_id = auth_org_id());

drop policy if exists mr_sel on mail_rules;
drop policy if exists mr_ins on mail_rules;
drop policy if exists mr_del on mail_rules;
create policy mr_sel on mail_rules for select using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
);
create policy mr_ins on mail_rules for insert with check (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
);
create policy mr_del on mail_rules for delete using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
);

drop policy if exists rh_sel on reservation_history;
create policy rh_sel on reservation_history for select using (org_id = auth_org_id());

-- ⑧ 設定の初期行（自動同期は OFF）
insert into mail_import_settings (org_id)
  select id from organizations
  on conflict (org_id) do nothing;

-- ⑨ 古い画面・古い端末からの上書きでメール由来の内容が壊れないようにするトリガー
--    ・ログイン中のユーザー（role = authenticated）の更新だけが対象。メール連携API（service role）や
--      SQL Editor（postgres）からの更新はそのまま通します。
--    ・メール連携で作られた予約について、メール由来の列と「キャンセル済み」を保護します。
--      （端末に残った古い予約一覧が丸ごと保存されても、キャンセル済みが復活しない）
create or replace function protect_mail_reservation() returns trigger
language plpgsql as $$
begin
  if current_user = 'authenticated' and old.mail_managed then
    new.mail_managed := old.mail_managed;
    new.ext_site := old.ext_site;
    new.ext_booking_no := old.ext_booking_no;
    new.plan_name := old.plan_name;
    new.total_amount := old.total_amount;
    new.mail_note := old.mail_note;
    new.mail_sent_at := old.mail_sent_at;
    new.cancelled_at := old.cancelled_at;
    if old.status = 'cancelled' then
      new.status := 'cancelled';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_protect_mail_reservation on reservations;
create trigger trg_protect_mail_reservation
  before update on reservations
  for each row execute function protect_mail_reservation();
