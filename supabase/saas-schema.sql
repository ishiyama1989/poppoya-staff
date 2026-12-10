-- =====================================================================
-- SNS Schedule SaaS版 スキーマ（マルチテナント＋Supabase Auth＋RLS）
-- 新しいSupabaseプロジェクトの SQL Editor で一度だけ実行する。
-- 既存の本番プロジェクトでは実行しないこと。
-- =====================================================================

-- ---- 組織（会社ごとのテナント） ----
create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  plan text not null default 'free',
  neppan_ical_url text, -- ねっぱん！のiCal(.ics)フィードURL（未設定ならnull=同期しない）
  theme text not null default 'coral', -- 画面の配色テーマ（coral/ocean/forest/lavender/charcoal）
  created_at timestamptz default now()
);

-- ---- プロフィール（auth.users と 1:1。氏名・役割・時給など） ----
create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  role text not null default 'member',        -- owner / member / cafe_manager
  hourly_rate integer not null default 0,
  receipt_name text,
  postal_code text, address text, phone text, email text,
  stamp_text text, stamp_shape text, stamp_orientation text, stamp_font text,
  shift_reminder_enabled boolean not null default true,
  shift_reminder_days_before integer not null default 1,
  created_at timestamptz default now()
);

-- 現在ログイン中ユーザーの org_id を返す（RLSで使用。SECURITY DEFINERで再帰回避）
create or replace function auth_org_id() returns uuid
language sql stable security definer set search_path = public as $$
  select org_id from profiles where id = auth.uid()
$$;

-- サインアップ時に「組織＋オーナーのプロフィール」を一括作成
create or replace function create_org_and_owner(org_name text, owner_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare new_org uuid;
begin
  if exists (select 1 from profiles where id = auth.uid()) then
    raise exception 'already has a profile';
  end if;
  insert into organizations(name) values (org_name) returning id into new_org;
  insert into profiles(id, org_id, name, role, email)
    values (auth.uid(), new_org, owner_name, 'owner',
            (select email from auth.users where id = auth.uid()));
  return new_org;
end $$;

-- 1社専用運用向け：最初の1人は会社を自動作成してオーナーに、
-- 2人目以降は既存の（最初に作られた）会社へ自動的にメンバー参加する。
-- 会社作成・招待コードの入力をユーザーに求めない。
create or replace function join_or_create_org(member_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare target_org uuid;
begin
  if exists (select 1 from profiles where id = auth.uid()) then
    raise exception 'already has a profile';
  end if;
  select id into target_org from organizations order by created_at limit 1;
  if target_org is null then
    insert into organizations(name) values ('宿ぽっぽや') returning id into target_org;
    insert into profiles(id, org_id, name, role, email)
      values (auth.uid(), target_org, member_name, 'owner',
              (select email from auth.users where id = auth.uid()));
  else
    insert into profiles(id, org_id, name, role, email)
      values (auth.uid(), target_org, member_name, 'member',
              (select email from auth.users where id = auth.uid()));
  end if;
  return target_org;
end $$;

-- サインアップ直後・プロフィール作成前のユーザーが、参加予定の（最初に作られた）
-- 会社の配色テーマだけを見られるようにする（ようこそ画面の背景色を合わせるため）。
-- organizations テーブル自体はプロフィール作成前は閲覧できないため、テーマだけを
-- 限定的に返すSECURITY DEFINER関数として用意する。
create or replace function get_org_theme() returns text
language sql stable security definer set search_path = public as $$
  select theme from organizations order by created_at limit 1
$$;

-- ---- データテーブル（すべて org_id を持ち、RLSで自組織のみ） ----
create table schedule_events (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  date text not null, type text not null, title text not null,
  location text default '', assignee_ids jsonb not null default '[]',
  start_time text default '', end_time text default '', note text default '',
  has_reward boolean not null default true
);

create table availability (
  org_id uuid not null references organizations(id) on delete cascade,
  user_id text not null, date text not null,
  slots jsonb not null default '[]', comment text default '',
  primary key (user_id, date)
);

create table app_requests (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  date text not null, from_user_id text, to_user_id text,
  type text not null, title text not null, location text default '',
  start_time text default '', end_time text default '', note text default '',
  status text not null default 'pending', event_id text
);

create table pay_confirmations (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  user_id text not null, quarter text not null,
  amount integer default 0, hours real default 0,
  work_amount integer default 0, video_amount integer default 0,
  note text, status text default 'requested',
  requested_at text, confirmed_at text, approved_at text
);

create table recipients (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  user_id text not null, name text not null, type text not null
);

create table comment_templates (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  user_id text not null, text text not null
);

create table event_approvals (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  event_id text not null, user_id text not null,
  hours real default 0, amount integer default 0, note text,
  work_amount integer, expense integer, extra_items jsonb,
  status text default 'requested', requested_at text, approved_at text
);

create table push_subscriptions (
  endpoint text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  user_id text not null, subscription jsonb not null, created_at timestamptz default now()
);

-- 出退勤打刻
create table time_clocks (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  user_id text not null, date text not null,
  clock_in text, clock_out text
);

-- シフト(予定)ごとの業務チェックリスト
create table shift_checklist_items (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  event_id text not null, text text not null, done boolean not null default false
);

-- 申し送り・引き継ぎメモ（日付単位）
create table handover_notes (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  date text not null, user_id text not null, text text not null, created_at text
);

-- 遅刻・欠勤の連絡
create table attendance_alerts (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  user_id text not null, date text not null, kind text not null,
  note text default '', created_at text
);

-- 宿泊予約。予約サイトからの通知メール経由（Edge Function）と、
-- 管理者がカレンダーから手入力したもの（source='manual'）の両方が入る。
create table reservations (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  neppan_booking_id text not null, -- 「予約サイト:予約番号」の形。サイト間で番号がかぶっても衝突しない
  source text default 'other',     -- manual / neppan / rakuten / jalan / booking / airbnb / ikyu / other
  checkin_date text not null, checkout_date text not null,
  checkin_time text default '15:00',
  room_type text default '', guest_name text default '',
  address text default '',
  adults integer default 0, children integer default 0, infants integer default 0,
  past_stay_count integer default 0,
  note text default '',
  status text not null default 'confirmed', synced_at timestamptz default now(),
  payment_method text, -- 'onsite'（現地決済） | 'prepaid'（事前決済）。未設定は既存データ
  payment_amount integer, -- 現地決済の金額（円）。事前決済のときは0
  plan_id text, -- 予約プラン（reservation_plans.id）
  unique (org_id, neppan_booking_id)
);

-- ※ 予約メール連携（ねっぱん！）用の追加列・テーブル・トリガーは supabase/reservation-mail-migration.sql にあります（追加のみ。実行は別途）。

-- 予約プラン（オーナーが設定画面で追加・削除する。名前のみ）
create table reservation_plans (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  sort_order integer not null default 0
);

-- LOCOMO CAFEの営業時間（1日1件。営業する日だけ登録する）
create table cafe_hours (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  date text not null,
  open_time text default '09:00',
  close_time text default '17:00',
  note text default '',
  unique (org_id, date)
);

-- LOCOMO CAFEの発注（カフェ管理人がオーナーへ送る仕入れ依頼）
create table cafe_orders (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  items text not null,
  note text default '',
  status text not null default 'pending', -- 'pending' | 'done'
  created_at timestamptz not null default now(),
  done_at timestamptz,
  cafe_date text, -- 対象のLOCOMO CAFE営業日 "YYYY-MM-DD"
  deadline text, -- 発注締切日（cafe_dateから各商品のリードタイムで計算） "YYYY-MM-DD"
  cancel_requested boolean not null default false, -- カフェ管理人が取り消しを依頼中か
  total_amount integer -- 発注時点の概算合計（円）。単価未設定の商品は含まない
);

-- 発注できる商品のマスタ（オーナー・カフェ管理人が登録する）
create table cafe_products (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  supplier text default '', -- 発注先
  quantity integer not null default 1, -- 1回あたりの基本数量
  unit text not null default 'g', -- 'g' | '個'
  lead_days integer not null default 1, -- 何日前までに発注が必要か
  sort_order integer not null default 0,
  unit_price numeric, -- 単価（円）。price_qty ぶんの金額。nullなら未設定
  price_qty numeric -- 単価の基準数量（例: 100g 800円 なら 100）。nullなら1
);

-- シフトのコマ（勤務パターン）。管理者が設定画面で追加・編集できる。
-- timing: checkin / every_morning / middle_day / checkout
create table shift_templates (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  timing text not null default 'checkin',
  start_time text not null default '09:00',
  end_time text not null default '17:00',
  sort_order integer not null default 0,
  required_staff integer -- 必要人員（nullなら上限なし）
);

-- 解析できなかった予約通知メール（書式変更の検知・後から手動対応するため保存）
create table reservation_mail_errors (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  raw_body text, reason text, created_at timestamptz default now()
);

-- 通知スケジュール（毎月◯日◯時に、指定したメンバーへプッシュ通知を送る設定）。
-- 管理者が設定画面で追加・編集する。実際の送信は send-scheduled-notifications
-- Edge Function が pg_cron から定期的に呼ばれて行う（service roleでRLSをバイパス）。
create table notification_schedules (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null, -- 通知の種類の名前（例: 稼働可能日の入力リマインド）
  message text not null,
  recipient_mode text not null default 'all', -- 'all' | 'selected'
  recipient_ids jsonb not null default '[]', -- recipient_mode='selected'のとき対象ユーザーIDを入れる
  day_of_month integer not null default 1, -- 1〜28（29〜31日は月によって存在しないため使わない）
  hour integer not null default 9,
  minute integer not null default 0,
  enabled boolean not null default true,
  last_sent_at timestamptz -- 二重送信防止（同じ月にもう送ったかの判定に使う）
);

-- シフト前通知（メンバー本人の設定）を「予定ID×ユーザーID」単位で送信済み管理する。
-- クライアントからは触らず、send-scheduled-notifications がservice roleでのみ読み書きする。
create table shift_reminder_log (
  event_id text not null,
  user_id uuid not null,
  sent_at timestamptz not null default now(),
  primary key (event_id, user_id)
);

-- =====================================================================
-- RLS：自分の組織のデータだけ読み書きできるようにする
-- =====================================================================
alter table organizations enable row level security;
create policy org_sel on organizations for select using (id = auth_org_id());
create policy org_ins on organizations for insert with check (true); -- サインアップ用
create policy org_upd on organizations for update using (id = auth_org_id());

alter table profiles enable row level security;
create policy prof_sel on profiles for select using (org_id = auth_org_id());
create policy prof_ins on profiles for insert with check (id = auth.uid());
create policy prof_upd on profiles for update using (id = auth.uid() or org_id = auth_org_id());
-- メンバー削除はオーナーのみ（同じ組織内で、かつ自分がowner権限を持つ場合だけ許可）
create policy prof_del on profiles for delete using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
);

-- データテーブル共通：org_id = 自組織 のみ
do $$
declare t text;
begin
  foreach t in array array[
    'schedule_events','availability','app_requests','pay_confirmations',
    'recipients','comment_templates','event_approvals',
    'push_subscriptions',
    'time_clocks','shift_checklist_items','handover_notes','attendance_alerts',
    'shift_templates'
  ] loop
    execute format('alter table %I enable row level security;', t);
    execute format('create policy s on %I for select using (org_id = auth_org_id());', t);
    execute format('create policy i on %I for insert with check (org_id = auth_org_id());', t);
    execute format('create policy u on %I for update using (org_id = auth_org_id()) with check (org_id = auth_org_id());', t);
    execute format('create policy d on %I for delete using (org_id = auth_org_id());', t);
  end loop;
end $$;

-- reservations は自組織のみ読み書き可（管理者がカレンダーから予約を手入力するため）。
-- メール連携での書き込みは Edge Function が service role で行う（RLSバイパス）。
alter table reservations enable row level security;
create policy res_sel on reservations for select using (org_id = auth_org_id());
create policy res_ins on reservations for insert with check (org_id = auth_org_id());
create policy res_upd on reservations for update using (org_id = auth_org_id()) with check (org_id = auth_org_id());
create policy res_del on reservations for delete using (org_id = auth_org_id());

alter table cafe_hours enable row level security;
create policy cafe_sel on cafe_hours for select using (org_id = auth_org_id());
create policy cafe_ins on cafe_hours for insert with check (org_id = auth_org_id());
create policy cafe_upd on cafe_hours for update using (org_id = auth_org_id()) with check (org_id = auth_org_id());
create policy cafe_del on cafe_hours for delete using (org_id = auth_org_id());

-- LOCOMO CAFEの販売商品（メニュー）。日報で売れた商品を入力するときの選択肢
create table cafe_menu_items (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  price integer not null default 0, -- 販売価格（円）
  sort_order integer not null default 0,
  category text, -- 'drink'（ドリンク） | 'food'（フード） | 'set'（セットメニュー） | null（未分類）
  choose_temp boolean not null default false, -- レジで会計するときに HOT / ICE を選ぶ
  components jsonb not null default '[]', -- セットの中身 [{menuId,qty}]
  variants jsonb not null default '[]' -- 会計のときに選ぶ種類 ["リンゴ","オレンジ"]
);

-- 日報の経費の項目（仕入れ・ガス代など）。日報で選ぶ候補
create table cafe_expense_items (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  sort_order integer not null default 0
);

-- LOCOMO CAFEの日報（1日1件）。items は売れた商品 [{menuId,name,price,qty}]
-- 商品名・価格は保存時点のものを持つ（あとから価格を変えても過去の売上が変わらないように）。
-- 記入者が退会しても日報は残す（user_id は set null）。
create table cafe_reports (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  date text not null, -- 対象の営業日 "YYYY-MM-DD"
  user_id uuid references profiles(id) on delete set null,
  items jsonb not null default '[]',
  sales integer not null default 0,
  expenses jsonb not null default '[]', -- 仕入れ・経費 [{id,categoryId,name,amount,orderId}]
  note text default '',
  open_time text, -- その日のカフェ営業時間（カレンダーの登録を保存時に写す）
  close_time text,
  hours_note text, -- 営業日のメモ（同上）
  from_register boolean not null default false, -- items/sales がレジの会計から自動で入っている
  manual_items jsonb, -- レジに置き換わる前の手入力（会計をすべて取り消すと戻す）
  manual_sales integer,
  updated_at timestamptz not null default now()
);

-- cafe_orders はオーナー・カフェ管理人のみ読み書き可。対応済みへの変更・削除はオーナーのみ。
alter table cafe_orders enable row level security;
create policy cafeorder_sel on cafe_orders for select using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role in ('owner', 'cafe_manager'))
);
create policy cafeorder_ins on cafe_orders for insert with check (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role in ('owner', 'cafe_manager'))
);
-- 更新はオーナー、または発注した本人（カフェ管理人が取り消し依頼フラグを立てるため）が可能
create policy cafeorder_upd on cafe_orders for update using (
  org_id = auth_org_id()
  and (
    exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
    or user_id = auth.uid()
  )
) with check (org_id = auth_org_id());
create policy cafeorder_del on cafe_orders for delete using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
);

-- cafe_products はオーナー・カフェ管理人が読み書き可能（発注の商品マスタ管理）。
alter table cafe_products enable row level security;
create policy cafeproduct_sel on cafe_products for select using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role in ('owner', 'cafe_manager'))
);
create policy cafeproduct_ins on cafe_products for insert with check (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role in ('owner', 'cafe_manager'))
);
create policy cafeproduct_upd on cafe_products for update using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role in ('owner', 'cafe_manager'))
) with check (org_id = auth_org_id());
create policy cafeproduct_del on cafe_products for delete using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role in ('owner', 'cafe_manager'))
);

-- cafe_menu_items（日報の販売商品）：閲覧はオーナー・カフェ管理人、追加・編集・削除はカフェ管理人のみ。
alter table cafe_menu_items enable row level security;
create policy cafemenu_sel on cafe_menu_items for select using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role in ('owner', 'cafe_manager'))
);
create policy cafemenu_ins on cafe_menu_items for insert with check (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'cafe_manager')
);
create policy cafemenu_upd on cafe_menu_items for update using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'cafe_manager')
) with check (org_id = auth_org_id());
create policy cafemenu_del on cafe_menu_items for delete using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'cafe_manager')
);

-- cafe_expense_items（経費の項目）：閲覧はオーナー・カフェ管理人、追加・編集・削除はカフェ管理人のみ。
alter table cafe_expense_items enable row level security;
create policy cafeexpense_sel on cafe_expense_items for select using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role in ('owner', 'cafe_manager'))
);
create policy cafeexpense_ins on cafe_expense_items for insert with check (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'cafe_manager')
);
create policy cafeexpense_upd on cafe_expense_items for update using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'cafe_manager')
) with check (org_id = auth_org_id());
create policy cafeexpense_del on cafe_expense_items for delete using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'cafe_manager')
);

-- cafe_reports（日報）：閲覧はオーナー・カフェ管理人のみ（メンバーには見せない）。
-- 作成・編集・削除はカフェ管理人のみ（オーナーは閲覧専用）。
alter table cafe_reports enable row level security;
create policy cafereport_sel on cafe_reports for select using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role in ('owner', 'cafe_manager'))
);
create policy cafereport_ins on cafe_reports for insert with check (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'cafe_manager')
);
create policy cafereport_upd on cafe_reports for update using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'cafe_manager')
) with check (org_id = auth_org_id());
create policy cafereport_del on cafe_reports for delete using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'cafe_manager')
);

-- reservation_plans は組織メンバー全員が閲覧可（予約一覧にプラン名を出すため）、
-- 追加・編集・削除はオーナーのみ。
alter table reservation_plans enable row level security;
create policy resplan_sel on reservation_plans for select using (org_id = auth_org_id());
create policy resplan_ins on reservation_plans for insert with check (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
);
create policy resplan_upd on reservation_plans for update using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
) with check (org_id = auth_org_id());
create policy resplan_del on reservation_plans for delete using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
);

-- notification_schedules は管理者(owner)のみ読み書き可。送信自体はEdge Functionが
-- service roleで行うため、last_sent_at の更新はRLSの影響を受けない。
alter table notification_schedules enable row level security;
create policy notif_sel on notification_schedules for select using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
);
create policy notif_ins on notification_schedules for insert with check (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
);
create policy notif_upd on notification_schedules for update using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
) with check (org_id = auth_org_id());
create policy notif_del on notification_schedules for delete using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
);

-- shift_reminder_log はポリシーなしでRLSを有効化するだけ（誰からも読み書きできない）。
-- Edge Functionはservice roleで動くためRLSごと素通りする。
alter table shift_reminder_log enable row level security;

NOTIFY pgrst, 'reload schema';

-- ===== カフェのレジ =====
-- 会計の記録。操作・閲覧はカフェ管理人のみ（オーナーは日報の合計だけを見る）。削除はできず、取り消しは voided_at を付ける。
create table cafe_sales (
  id text primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  date text not null, -- 会計した日 "YYYY-MM-DD"
  sold_at timestamptz not null default now(),
  user_id uuid references profiles(id) on delete set null,
  items jsonb not null default '[]', -- [{menuId,name,price,qty}]
  total integer not null default 0,
  payment text not null default 'cash', -- 'cash' | 'qr' | 'card' | 'other'
  received integer, -- 現金の預かり金額
  voided_at timestamptz, -- 取り消した日時
  order_no integer, -- その日の注文番号（注文票）
  prepared jsonb not null default '[]', -- 明細ごとの「作った」数
  served_at timestamptz -- お客様に渡した日時
);
create index cafe_sales_org_date on cafe_sales (org_id, date);

alter table cafe_sales enable row level security;
create policy cafesale_sel on cafe_sales for select using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'cafe_manager')
);
create policy cafesale_ins on cafe_sales for insert with check (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'cafe_manager')
);
create policy cafesale_upd on cafe_sales for update using (
  org_id = auth_org_id()
  and exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'cafe_manager')
) with check (org_id = auth_org_id());

-- 取り消した会計は、古い内容が送り直されても取り消しのままにする
create or replace function cafe_sale_keep_void() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.voided_at is not null then new.voided_at := old.voided_at; end if;
  return new;
end $$;
create trigger cafe_sale_keep_void before update on cafe_sales
  for each row execute function cafe_sale_keep_void();

-- その日のレジの集計（取り消しを除く）。下のトリガーからだけ使う
create or replace function cafe_register_summary(p_org uuid, p_date text, out o_items jsonb, out o_sales integer, out o_cnt integer)
language sql security definer set search_path = public as $$
  with s as (
    select * from cafe_sales where org_id = p_org and date = p_date and voided_at is null
  ), l as (
    -- parts はセットメニューの中身（単品の数を数えるために残す）
    select e.item->>'menuId' as menu_id, e.item->>'name' as name, (e.item->>'price')::int as price,
      e.item->'parts' as parts, sum((e.item->>'qty')::int)::int as qty
    from s cross join lateral jsonb_array_elements(s.items) as e(item)
    group by 1, 2, 3, 4
  )
  select
    coalesce((select jsonb_agg(
      jsonb_strip_nulls(jsonb_build_object('menuId', menu_id, 'name', name, 'price', price, 'qty', qty, 'parts', parts))
      order by name, price) from l), '[]'::jsonb),
    coalesce((select sum(price * qty)::int from l), 0),
    (select count(*)::int from s)
$$;
revoke all on function cafe_register_summary(uuid, text) from public, anon, authenticated;

-- レジの会計がある日の日報は、保存するときに必ず会計の集計にする（手入力の分は manual_* に残す）
create or replace function cafe_report_apply_register() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select * into r from cafe_register_summary(new.org_id, new.date);
  if r.o_cnt > 0 then
    if tg_op = 'UPDATE' then
      if not old.from_register and old.sales > 0 then
        new.manual_items := old.items;
        new.manual_sales := old.sales;
      end if;
    end if;
    new.items := r.o_items;
    new.sales := r.o_sales;
    new.from_register := true;
  end if;
  return new;
end $$;
create trigger cafe_report_apply_register before insert or update on cafe_reports
  for each row execute function cafe_report_apply_register();

-- 会計・取り消しのたびに、その日の日報を作成・更新する
create or replace function cafe_sale_sync_report() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select * into r from cafe_register_summary(new.org_id, new.date);
  if r.o_cnt > 0 then
    update cafe_reports set updated_at = now() where org_id = new.org_id and date = new.date;
    if not found then
      insert into cafe_reports (id, org_id, date, user_id, updated_at)
      values ('cafereport:' || new.org_id || ':' || new.date, new.org_id, new.date, new.user_id, now())
      on conflict (id) do update set updated_at = now();
    end if;
  else
    -- その日の会計がすべて取り消されたら、レジを使う前の内容に戻す
    update cafe_reports
      set items = coalesce(manual_items, '[]'::jsonb), sales = coalesce(manual_sales, 0),
          from_register = false, manual_items = null, manual_sales = null, updated_at = now()
      where org_id = new.org_id and date = new.date and from_register;
  end if;
  return null;
end $$;
create trigger cafe_sale_sync_report after insert or update on cafe_sales
  for each row execute function cafe_sale_sync_report();

