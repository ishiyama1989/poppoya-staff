-- ============================================================================
-- 予約キャンセル時の「シフトなくなりました」通知（担当スタッフへの確認＋管理者への再通知）
--
-- ■ 方針
--   ・追加だけです。既存のテーブル・行・シフト（schedule_events）・勤怠には一切触れません。
--   ・何度実行しても同じ結果になります。
--   ・通知の作成はメール連携API（service role）だけが行います。
--     スタッフは自分宛ての通知を読み、「承認」ボタン（ack_shift_cancel_notice）で承認済みにするだけです。
--
-- ■ 実行手順（Supabase ダッシュボード → SQL Editor に貼り付けて Run）
--   reservation-mail-migration.sql を実行済みであること（auth_org_id() などを使います）
-- ============================================================================

create table if not exists shift_cancel_notices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  reservation_id text not null,        -- キャンセルされた予約
  user_id text not null,               -- 通知するスタッフ（profiles.id）
  event_id text,                       -- 対象のシフト（schedule_events.id）。依頼中の場合は null
  request_id text,                     -- 対象の依頼（app_requests.id）。承認済みシフトの場合は null
  shift_date text not null,            -- シフトの日付 YYYY-MM-DD
  shift_title text not null,           -- 業務名（清掃・朝食対応など）
  start_time text default '',
  end_time text default '',
  created_at timestamptz not null default now(),
  acked_at timestamptz,                -- スタッフが「承認」した日時
  admin_reminded_at timestamptz,       -- 未承認のまま前日になり、管理者へ再通知した日時
  unique (org_id, reservation_id, user_id, shift_date, shift_title, start_time)
);
create index if not exists shift_cancel_notices_user on shift_cancel_notices (user_id, acked_at);
create index if not exists shift_cancel_notices_date on shift_cancel_notices (org_id, shift_date);

alter table shift_cancel_notices enable row level security;

-- 自分宛ての通知、またはオーナー（管理者）は組織の全員分を読める。書き込みのポリシーはなし
drop policy if exists scn_sel on shift_cancel_notices;
create policy scn_sel on shift_cancel_notices for select using (
  org_id = auth_org_id()
  and (
    user_id = auth.uid()::text
    or exists (select 1 from profiles me where me.id = auth.uid() and me.role = 'owner')
  )
);

-- スタッフが自分宛ての通知を「承認」する。変えられるのは承認日時だけ（他の列は触れません）
create or replace function ack_shift_cancel_notice(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update shift_cancel_notices
     set acked_at = now()
   where id = p_id
     and user_id = auth.uid()::text
     and acked_at is null
$$;
revoke all on function ack_shift_cancel_notice(uuid) from public;
grant execute on function ack_shift_cancel_notice(uuid) to authenticated;
