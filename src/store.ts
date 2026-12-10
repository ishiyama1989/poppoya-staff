import type {
  AppRequest,
  AttendanceAlert,
  Availability,
  CafeExpenseItem,
  CafeMenuCategory,
  CafeHours,
  CafeMenuItem,
  CafeOrder,
  CafeProduct,
  CafeReport,
  CafeReportExpense,
  CafeReportItem,
  CafePayment,
  CafeSale,
  ChecklistItem,
  CommentTemplate,
  HandoverNote,
  NotificationSchedule,
  PayConfirmation,
  Recipient,
  RecipientType,
  Reservation,
  ReservationPlan,
  Role,
  ScheduleEvent,
  ShiftTemplate,
  TimeClock,
  User,
} from "./types";
import type { EventApproval } from "./types";
import {
  DEFAULT_CHECKIN_TIME,
  ROOM_TYPES,
  DEFAULT_CAFE_OPEN_TIME,
  DEFAULT_CAFE_CLOSE_TIME,
  MANUAL_RESERVATION_SOURCES,
  DEFAULT_SHIFT_TEMPLATES,
} from "./types";
import { addDays, todayStr } from "./lib/date";
import { ticketMade } from "./lib/orders";
import { pinToAuthPassword } from "./lib/auth";
import {
  supabase,
  syncUsers,
  syncProfiles,
  syncEvents,
  syncAvailability,
  syncRequests,
  syncPayConfirmations,
  syncRecipients,
  syncTemplates,
  syncEventApprovals,
  syncTimeClocks,
  syncChecklistItems,
  syncHandoverNotes,
  syncReservations,
  syncReservationPlans,
  syncCafeHours,
  syncCafeOrders,
  syncCafeProducts,
  syncCafeExpenseItems,
  syncCafeMenuItems,
  syncCafeReports,
  upsertCafeSale,
  getOrgId,
  syncShiftTemplates,
  syncNotificationSchedules,
  deleteRemote,
} from "./lib/supabase";

const KEYS = {
  users: "sns_users",
  events: "sns_events",
  avail: "sns_availability",
  session: "sns_session",
  templates: "sns_comment_templates",
  requests: "sns_requests",
  payConf: "sns_pay_confirmations",
  recipients: "sns_recipients",
  eventApprovals: "sns_event_approvals",
  reservations: "sns_reservations",
  reservationPlans: "sns_reservation_plans",
  cafeHours: "sns_cafe_hours",
  cafeOrders: "sns_cafe_orders",
  cafeProducts: "sns_cafe_products",
  cafeReports: "sns_cafe_reports",
  cafeMenuItems: "sns_cafe_menu_items",
  cafeExpenseItems: "sns_cafe_expense_items",
  cafeSales: "sns_cafe_sales", // サーバーから読み込んだレジの会計
  cafeSalesUnsent: "sns_cafe_sales_unsent", // まだ送れていない会計（読み込みで上書きしない）
  shiftTemplates: "sns_shift_templates",
  timeClocks: "sns_time_clocks",
  checklistItems: "sns_checklist_items",
  handoverNotes: "sns_handover_notes",
  attendanceAlerts: "sns_attendance_alerts",
  notificationSchedules: "sns_notification_schedules",
  version: "sns_schema_version",
};

const SCHEMA_VERSION = "5";

// オーナーは固定IDにして、どの端末で初期化しても1行に収束させる（重複防止）
const OWNER_ID = "owner-momoka";

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write<T>(key: string, value: T): void {
  localStorage.setItem(key, JSON.stringify(value));
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 10);
}

// オーナーアカウントを作成（固定ID）。Supabaseが確実に空のときだけ App から呼ぶ。
export function seedOwner(): void {
  const owner: User = {
    id: OWNER_ID,
    name: "Momoka",
    password: "0000",
    role: "owner",
    hourlyRate: 0,
  };
  write<User[]>(KEYS.users, [owner]);
  write(KEYS.version, SCHEMA_VERSION);
  syncUsers([owner]);
}

// ---- ユーザー ----
export function getUsers(): User[] {
  return read<User[]>(KEYS.users, []);
}

export function saveUsers(users: User[]): void {
  write(KEYS.users, users);
  syncProfiles(users); // SaaS版：profiles テーブルを更新
}

// オーナー以外の全スタッフ（メンバー・カフェ管理人）
export function getMembers(): User[] {
  return getUsers().filter((u) => u.role !== "owner");
}

export function registerUser(input: {
  name: string;
  password: string;
  postalCode?: string;
  address?: string;
  phone?: string;
  email?: string;
}): { ok: true; user: User } | { ok: false; error: string } {
  const users = getUsers();
  const name = input.name.trim();
  if (users.some((u) => u.name === name)) {
    return { ok: false, error: "この名前は既に登録されています" };
  }
  const user: User = {
    id: uid(),
    name,
    password: input.password,
    role: "member",
    hourlyRate: 0,
    postalCode: input.postalCode?.trim() || undefined,
    address: input.address?.trim() || undefined,
    phone: input.phone?.trim() || undefined,
    email: input.email?.trim() || undefined,
  };
  saveUsers([...users, user]);
  return { ok: true, user };
}

export function updateUserProfile(
  userId: string,
  fields: {
    receiptName?: string;
    postalCode?: string;
    address?: string;
    phone?: string;
    email?: string;
    stamp?: User["stamp"];
    shiftReminderEnabled?: boolean;
    shiftReminderDaysBefore?: number;
  }
): User | null {
  let updated: User | null = null;
  saveUsers(
    getUsers().map((u) => {
      if (u.id !== userId) return u;
      updated = {
        ...u,
        receiptName: fields.receiptName?.trim() || undefined,
        postalCode: fields.postalCode?.trim() || undefined,
        address: fields.address?.trim() || undefined,
        phone: fields.phone?.trim() || undefined,
        email: fields.email?.trim() || undefined,
        stamp: fields.stamp,
        shiftReminderEnabled: fields.shiftReminderEnabled,
        shiftReminderDaysBefore: fields.shiftReminderDaysBefore,
      };
      return updated;
    })
  );
  return updated;
}

export function login(
  name: string,
  password: string
): { ok: true; user: User } | { ok: false; error: string } {
  const user = getUsers().find(
    (u) => u.name === name.trim() && u.password === password
  );
  if (!user) return { ok: false, error: "名前またはパスワードが違います" };
  write(KEYS.session, user.id);
  return { ok: true, user };
}

export function logout(): void {
  localStorage.removeItem(KEYS.session);
}

export function currentUser(): User | null {
  const id = read<string | null>(KEYS.session, null);
  if (!id) return null;
  return getUsers().find((u) => u.id === id) ?? null;
}

// SaaS版：パスワード変更は Supabase Auth で行う（4桁の数字）
export async function changePassword(
  _userId: string,
  _current: string,
  next: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!/^\d{4}$/.test(next)) {
    return { ok: false, error: "パスワードは4桁の数字にしてください" };
  }
  const { error } = await supabase.auth.updateUser({ password: pinToAuthPassword(next) });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export function updateHourlyRate(userId: string, rate: number): void {
  saveUsers(getUsers().map((u) => (u.id === userId ? { ...u, hourlyRate: rate } : u)));
}

export function updateUser(
  userId: string,
  fields: { name: string; hourlyRate: number; role?: Role; password?: string }
): { ok: true } | { ok: false; error: string } {
  const users = getUsers();
  const target = users.find((u) => u.id === userId);
  if (!target) return { ok: false, error: "ユーザーが見つかりません" };
  const name = fields.name.trim();
  if (!name) return { ok: false, error: "名前を入力してください" };
  if (users.some((u) => u.id !== userId && u.name === name))
    return { ok: false, error: "この名前は既に使われています" };

  saveUsers(
    users.map((u) =>
      u.id === userId
        ? {
            ...u,
            name,
            hourlyRate: fields.hourlyRate,
            // オーナーの役割は変更させない（getMembers()の対象外のため、この関数からは通常渡らない）
            role: fields.role && u.role !== "owner" ? fields.role : u.role,
            password: fields.password ? fields.password : u.password,
          }
        : u
    )
  );
  return { ok: true };
}

// メンバーを削除する。本人が関わるデータ（依頼・稼働可能日・報酬記録など）も
// あわせて消す。予定（schedule_events）自体は残し、担当者からのみ外す。
export function deleteUser(userId: string): void {
  write(KEYS.users, getUsers().filter((u) => u.id !== userId));
  deleteRemote("profiles", { id: userId });

  saveEvents(
    getEvents().map((e) => ({
      ...e,
      assigneeIds: e.assigneeIds.filter((id) => id !== userId),
    }))
  );

  write(KEYS.avail, getAvailability().filter((a) => a.userId !== userId));
  deleteRemote("availability", { user_id: userId });

  write(
    KEYS.templates,
    read<CommentTemplate[]>(KEYS.templates, []).filter((t) => t.userId !== userId)
  );
  deleteRemote("comment_templates", { user_id: userId });

  write(KEYS.requests, getRequests().filter((r) => r.toUserId !== userId));
  deleteRemote("app_requests", { to_user_id: userId });

  write(KEYS.payConf, getPayConfirmations().filter((p) => p.userId !== userId));
  deleteRemote("pay_confirmations", { user_id: userId });

  write(KEYS.eventApprovals, getEventApprovals().filter((a) => a.userId !== userId));
  deleteRemote("event_approvals", { user_id: userId });

  write(KEYS.timeClocks, getTimeClocks().filter((t) => t.userId !== userId));
  deleteRemote("time_clocks", { user_id: userId });

  write(KEYS.handoverNotes, getHandoverNotes().filter((n) => n.userId !== userId));
  deleteRemote("handover_notes", { user_id: userId });

  write(KEYS.attendanceAlerts, getAttendanceAlerts().filter((a) => a.userId !== userId));
  deleteRemote("attendance_alerts", { user_id: userId });

  write(
    KEYS.recipients,
    read<Recipient[]>(KEYS.recipients, []).filter((r) => r.userId !== userId)
  );
  deleteRemote("recipients", { user_id: userId });

  deleteRemote("push_subscriptions", { user_id: userId });
}

// ---- 予定 ----
export function getEvents(): ScheduleEvent[] {
  return read<ScheduleEvent[]>(KEYS.events, []);
}

export function saveEvents(events: ScheduleEvent[]): void {
  write(KEYS.events, events);
  syncEvents(events);
}

export function upsertEvent(ev: ScheduleEvent): void {
  const events = getEvents();
  const idx = events.findIndex((e) => e.id === ev.id);
  if (idx >= 0) events[idx] = ev;
  else events.push(ev);
  saveEvents(events);
}

export function deleteEvent(id: string): void {
  write(KEYS.events, getEvents().filter((e) => e.id !== id));
  deleteRemote("schedule_events", { id });
}

// ---- アプリ内通知（自分に割り当てられた新しい予定） ----
function seenEventsKey(userId: string): string {
  return `sns_seen_events_${userId}`;
}

// まだ確認していない、自分が担当の予定
export function getUnseenAssignedEvents(userId: string): ScheduleEvent[] {
  const seen = read<string[]>(seenEventsKey(userId), []);
  return getEvents().filter(
    (e) => e.assigneeIds.includes(userId) && !seen.includes(e.id)
  );
}

// 自分が担当の予定をすべて「確認済み」にする
export function markAssignedEventsSeen(userId: string): void {
  const ids = getEvents()
    .filter((e) => e.assigneeIds.includes(userId))
    .map((e) => e.id);
  write(seenEventsKey(userId), ids);
}

// ---- 空き状況 ----
export function getAvailability(): Availability[] {
  return read<Availability[]>(KEYS.avail, []).map((a) => ({
    userId: a.userId,
    date: a.date,
    slots: Array.isArray(a.slots) ? a.slots : [],
    comment: typeof a.comment === "string" ? a.comment : "",
  }));
}

export function getAvailabilityFor(
  userId: string,
  date: string
): Availability | null {
  return getAvailability().find((a) => a.userId === userId && a.date === date) ?? null;
}

export function setAvailability(
  userId: string,
  date: string,
  slots: Availability["slots"],
  comment: string
): void {
  const list = getAvailability().filter(
    (a) => !(a.userId === userId && a.date === date)
  );
  if (slots.length > 0 || comment.trim()) {
    const row = { userId, date, slots, comment: comment.trim() };
    list.push(row);
    write(KEYS.avail, list);
    syncAvailability([row]);
  } else {
    // 空にした場合はその日の登録を削除
    write(KEYS.avail, list);
    deleteRemote("availability", { user_id: userId, date });
  }
}

export function availabilityOn(date: string): Availability[] {
  return getAvailability().filter(
    (a) => a.date === date && (a.slots.length > 0 || a.comment)
  );
}

// ---- コメント定型文 ----
export function getCommentTemplates(userId: string): CommentTemplate[] {
  return read<CommentTemplate[]>(KEYS.templates, []).filter(
    (t) => t.userId === userId
  );
}

export function addCommentTemplate(userId: string, text: string): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  const all = read<CommentTemplate[]>(KEYS.templates, []);
  if (all.some((t) => t.userId === userId && t.text === trimmed)) return;
  all.push({ id: uid(), userId, text: trimmed });
  write(KEYS.templates, all);
  syncTemplates(all);
}

export function deleteCommentTemplate(id: string): void {
  const all = read<CommentTemplate[]>(KEYS.templates, []).filter(
    (t) => t.id !== id
  );
  write(KEYS.templates, all);
  deleteRemote("comment_templates", { id });
}

// ---- 依頼（申請） ----
export function getRequests(): AppRequest[] {
  return read<AppRequest[]>(KEYS.requests, []);
}

function saveRequests(rs: AppRequest[]): void {
  write(KEYS.requests, rs);
  syncRequests(rs);
}

export function addRequest(input: Omit<AppRequest, "id" | "status">): void {
  const rs = getRequests();
  rs.push({ ...input, id: uid(), status: "pending" });
  saveRequests(rs);
}

export function requestsOn(date: string): AppRequest[] {
  return getRequests().filter((r) => r.date === date);
}

export function pendingRequestsForUser(userId: string): AppRequest[] {
  return getRequests().filter(
    (r) => r.toUserId === userId && r.status === "pending"
  );
}

export function requestsForUser(userId: string): AppRequest[] {
  return getRequests()
    .filter((r) => r.toUserId === userId)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

// オーナー：自分が送った依頼（すべて。日付が新しい順）
export function requestsFromUser(userId: string): AppRequest[] {
  return getRequests()
    .filter((r) => r.fromUserId === userId)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

// オーナー：承認待ちの依頼件数（タブのバッジ表示用）
export function pendingRequestsSentByUser(userId: string): number {
  return getRequests().filter(
    (r) => r.fromUserId === userId && r.status === "pending"
  ).length;
}

// ---- アプリ内通知（自分が送った依頼が承認・却下された） ----
function seenRespondedRequestsKey(userId: string): string {
  return `sns_seen_responded_requests_${userId}`;
}

// まだ確認していない、自分が送って承認/却下された依頼（カレンダー上部のバナー用）
export function getUnseenRespondedRequests(userId: string): AppRequest[] {
  const seen = read<string[]>(seenRespondedRequestsKey(userId), []);
  return getRequests().filter(
    (r) => r.fromUserId === userId && r.status !== "pending" && !seen.includes(r.id)
  );
}

// 自分が送って承認/却下された依頼をすべて「確認済み」にする
export function markRespondedRequestsSeen(userId: string): void {
  const ids = getRequests()
    .filter((r) => r.fromUserId === userId && r.status !== "pending")
    .map((r) => r.id);
  write(seenRespondedRequestsKey(userId), ids);
}

// コマの必要人員に対する承認状況。同じ日・業務名・時間の予定の担当者を重複なしで数える。
// コマ設定に一致しない依頼（手動依頼など）や、必要人員が未設定のコマは required=undefined（上限なし）。
export function slotStaffStatus(
  date: string,
  title: string,
  start: string,
  end: string
): { required?: number; assigneeIds: Set<string> } {
  const required = getShiftTemplates().find(
    (t) => t.name === title && t.startTime === start && t.endTime === end
  )?.requiredStaff;
  const assigneeIds = new Set(
    getEvents()
      .filter((e) => e.date === date && e.title === title && e.start === start && e.end === end)
      .flatMap((e) => e.assigneeIds)
  );
  return { required: required && required > 0 ? required : undefined, assigneeIds };
}

// この依頼を承認すると必要人員を超えてしまうか（すでに本人が担当者なら人数は増えないので対象外）
export function isRequestSlotFull(
  r: Pick<AppRequest, "date" | "title" | "start" | "end" | "toUserId">
): boolean {
  const { required, assigneeIds } = slotStaffStatus(r.date, r.title, r.start, r.end);
  return required !== undefined && assigneeIds.size >= required && !assigneeIds.has(r.toUserId);
}

export const SLOT_FULL_MESSAGE = "必要人員が満たされています";

export function approveRequest(id: string): { ok: true } | { ok: false; error: string } {
  const rs = getRequests();
  const r = rs.find((x) => x.id === id);
  if (!r || r.status !== "pending") return { ok: false, error: "この依頼は承認できません" };
  if (isRequestSlotFull(r)) return { ok: false, error: SLOT_FULL_MESSAGE };
  r.status = "approved";
  saveRequests(rs);

  const events = getEvents();
  // 1) eventId が分かればその予定（同一端末で依頼を作った場合）
  let target = r.eventId ? events.find((e) => e.id === r.eventId) : undefined;
  // 2) 内容が一致する既存予定を探す（重複作成を防ぐ・端末をまたいでも有効）
  if (!target) {
    target = events.find(
      (e) =>
        e.date === r.date &&
        e.title === r.title &&
        e.type === r.type &&
        e.start === r.start &&
        e.end === r.end
    );
  }
  // 既存の予定があれば、依頼内容（勤務時間の変更など）を反映しつつ担当者を追加する。
  // これにより、時間変更の依頼は承認されて初めて予定に反映される。
  if (target) {
    const assigneeIds = target.assigneeIds.includes(r.toUserId)
      ? target.assigneeIds
      : [...target.assigneeIds, r.toUserId];
    upsertEvent({
      ...target,
      title: r.title,
      location: r.location,
      start: r.start,
      end: r.end,
      note: r.note,
      assigneeIds,
    });
    return { ok: true };
  }
  // 3) 元になる予定がない（手動依頼など）場合のみ新規作成
  upsertEvent({
    id: uid(),
    date: r.date,
    type: r.type,
    title: r.title,
    location: r.location,
    assigneeIds: [r.toUserId],
    start: r.start,
    end: r.end,
    note: r.note,
  });
  return { ok: true };
}

export function rejectRequest(id: string): void {
  const rs = getRequests();
  const r = rs.find((x) => x.id === id);
  if (!r || r.status !== "pending") return;
  r.status = "rejected";
  saveRequests(rs);
}

// ---- 報酬の確認依頼 ----
function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getPayConfirmations(): PayConfirmation[] {
  return read<PayConfirmation[]>(KEYS.payConf, []);
}

function savePayConfirmations(list: PayConfirmation[]): void {
  write(KEYS.payConf, list);
  syncPayConfirmations(list);
}

export function payConfirmationFor(
  userId: string,
  quarter: string
): PayConfirmation | null {
  return (
    getPayConfirmations().find(
      (p) => p.userId === userId && p.quarter === quarter
    ) ?? null
  );
}

// 管理者が稼働時間・報酬を確定して承認する（メンバーの報酬に反映される）
export function approvePayment(
  userId: string,
  quarter: string,
  data: { hours: number; workAmount: number; videoAmount: number; note?: string }
): void {
  const list = getPayConfirmations();
  const idx = list.findIndex(
    (p) => p.userId === userId && p.quarter === quarter
  );
  const workAmount = Math.round(data.workAmount) || 0;
  const videoAmount = Math.round(data.videoAmount) || 0;
  const rec: PayConfirmation = {
    id: idx >= 0 ? list[idx].id : uid(),
    userId,
    quarter,
    hours: data.hours,
    workAmount,
    videoAmount,
    amount: workAmount + videoAmount,
    note: data.note?.trim() || undefined,
    status: "approved",
    requestedAt: idx >= 0 ? list[idx].requestedAt : today(),
    approvedAt: today(),
  };
  if (idx >= 0) list[idx] = rec;
  else list.push(rec);
  savePayConfirmations(list);
}

// 承認を取り消す（メンバーへの反映を解除）
export function unapprovePayment(userId: string, quarter: string): void {
  const list = getPayConfirmations().filter(
    (p) => !(p.userId === userId && p.quarter === quarter)
  );
  write(KEYS.payConf, list);
  syncPayConfirmations(list);
  deleteRemote("pay_confirmations", { user_id: userId, quarter });
}

export function pendingPayConfirmationsForUser(
  userId: string
): PayConfirmation[] {
  return getPayConfirmations().filter(
    (p) => p.userId === userId && p.status === "approved"
  );
}

// ---- 承認された報酬の未読通知（メンバー） ----
function seenPayKey(userId: string): string {
  return `sns_seen_pay_${userId}`;
}

export function getUnseenApprovedPayments(userId: string): PayConfirmation[] {
  const seen = read<string[]>(seenPayKey(userId), []);
  return getPayConfirmations().filter(
    (p) =>
      p.userId === userId &&
      p.status === "approved" &&
      !seen.includes(`${p.id}:${p.approvedAt ?? ""}`)
  );
}

export function markPaymentsSeen(userId: string): void {
  const ids = getPayConfirmations()
    .filter((p) => p.userId === userId && p.status === "approved")
    .map((p) => `${p.id}:${p.approvedAt ?? ""}`);
  write(seenPayKey(userId), ids);
}

// ---- 宛名帳 ----
export function getRecipients(userId: string): Recipient[] {
  return read<Recipient[]>(KEYS.recipients, []).filter(
    (r) => r.userId === userId
  );
}

export function addRecipient(
  userId: string,
  name: string,
  type: RecipientType
): void {
  const trimmed = name.trim();
  if (!trimmed) return;
  const all = read<Recipient[]>(KEYS.recipients, []);
  if (
    all.some(
      (r) => r.userId === userId && r.name === trimmed && r.type === type
    )
  )
    return;
  all.push({ id: uid(), userId, name: trimmed, type });
  write(KEYS.recipients, all);
  syncRecipients(all);
}

export async function deleteRecipient(id: string): Promise<void> {
  const all = read<Recipient[]>(KEYS.recipients, []);
  write(KEYS.recipients, all.filter((r) => r.id !== id));
  const { error } = await supabase.from("recipients").delete().eq("id", id);
  if (error) {
    write(KEYS.recipients, all);
    throw error;
  }
}

// ---- 予定ごとの報酬承認 ----
export function getEventApprovals(): EventApproval[] {
  return read<EventApproval[]>(KEYS.eventApprovals, []);
}

function saveEventApprovals(list: EventApproval[]): void {
  write(KEYS.eventApprovals, list);
  syncEventApprovals(list);
}

export function approvalForEvent(
  eventId: string,
  userId: string
): EventApproval | null {
  return (
    getEventApprovals().find(
      (a) => a.eventId === eventId && a.userId === userId
    ) ?? null
  );
}

// 管理者：予定の報酬をメンバーに承認依頼する（内訳付き）
export function requestEventApproval(
  eventId: string,
  userId: string,
  hours: number,
  amount: number,
  note?: string,
  breakdown?: {
    workAmount?: number;
    expense?: number;
    extraItems?: { name: string; amount: number }[];
  }
): void {
  const list = getEventApprovals();
  const idx = list.findIndex(
    (a) => a.eventId === eventId && a.userId === userId
  );
  const items = (breakdown?.extraItems ?? []).filter((it) => it.amount);
  const rec: EventApproval = {
    id: idx >= 0 ? list[idx].id : uid(),
    eventId,
    userId,
    hours,
    amount: Math.round(amount) || 0,
    note: note?.trim() || undefined,
    workAmount: breakdown?.workAmount,
    expense: breakdown?.expense || undefined,
    extraItems: items.length ? items : undefined,
    status: "requested",
    requestedAt: today(),
  };
  if (idx >= 0) list[idx] = rec;
  else list.push(rec);
  saveEventApprovals(list);
}

// メンバー：承認依頼を承認（報酬が確定）
export function approveEventApproval(id: string): void {
  const list = getEventApprovals();
  const a = list.find((x) => x.id === id);
  if (!a || a.status !== "requested") return;
  a.status = "approved";
  a.approvedAt = today();
  saveEventApprovals(list);
}

// メンバー：承認依頼を却下
export function rejectEventApproval(id: string): void {
  const list = getEventApprovals();
  const a = list.find((x) => x.id === id);
  if (!a || a.status !== "requested") return;
  a.status = "rejected";
  saveEventApprovals(list);
}

// 管理者：まだ承認依頼を送っていない「過ぎた予定×担当者」の一覧
export interface AwaitingApprovalItem {
  event: ScheduleEvent;
  userId: string;
}
export function eventsAwaitingAdmin(): AwaitingApprovalItem[] {
  const t = today();
  const approvals = getEventApprovals();
  const items: AwaitingApprovalItem[] = [];
  for (const e of getEvents()) {
    if (e.date >= t) continue; // 過ぎた予定のみ
    for (const userId of e.assigneeIds) {
      const has = approvals.some(
        (a) => a.eventId === e.id && a.userId === userId
      );
      if (!has) items.push({ event: e, userId });
    }
  }
  return items.sort((a, b) => (a.event.date < b.event.date ? 1 : -1));
}

export function countAwaitingAdmin(): number {
  return eventsAwaitingAdmin().length;
}

// メンバー宛の承認待ち（承認依頼が届いている）
export function pendingEventApprovalsForUser(userId: string): EventApproval[] {
  return getEventApprovals().filter(
    (a) => a.userId === userId && a.status === "requested"
  );
}

// メンバーの承認済み報酬
export function approvedEventApprovalsForUser(userId: string): EventApproval[] {
  return getEventApprovals().filter(
    (a) => a.userId === userId && a.status === "approved"
  );
}


// ---- 宿泊予約（ねっぱん！から同期。読み取り専用） ----
export function getReservations(): Reservation[] {
  return read<Reservation[]>(KEYS.reservations, []);
}

// 指定日に宿泊中（チェックイン〜チェックアウト前日まで）の予約
export function reservationsOn(date: string): Reservation[] {
  return getReservations().filter(
    (r) =>
      r.status === "confirmed" &&
      r.checkinDate <= date &&
      date < r.checkoutDate
  );
}

// 同じ部屋の宿泊期間が重なっている予約を探す（1室1日1組までのため）。
// 自分自身は対象外。重なりがなければ null。
export function findRoomConflict(target: Reservation): Reservation | null {
  return (
    getReservations().find(
      (r) =>
        r.id !== target.id &&
        r.status === "confirmed" &&
        r.roomType === target.roomType &&
        // 期間が少しでも重なっていれば衝突（チェックアウト日は次の組が入れる）
        target.checkinDate < r.checkoutDate &&
        r.checkinDate < target.checkoutDate
    ) ?? null
  );
}

// その日にすでにシフトが入っているスタッフの名前（基本は1日1人のため確認に使う）
export function staffNamesOn(date: string): string[] {
  const nameById: Record<string, string> = {};
  for (const u of getUsers()) nameById[u.id] = u.name;
  const names = new Set<string>();
  for (const e of getEvents()) {
    if (e.date !== date) continue;
    for (const id of e.assigneeIds) if (nameById[id]) names.add(nameById[id]);
  }
  return [...names];
}

// 管理者がカレンダーから手入力した予約を保存する（新規・編集どちらも）。
// サーバーへは「変更した1件だけ」を送る。端末に残っている古い予約一覧を丸ごと送ると、
// メール連携で更新されたキャンセル等を古い内容で上書きしてしまうため。
export function upsertReservation(reservation: Reservation): void {
  const list = getReservations();
  const idx = list.findIndex((r) => r.id === reservation.id);
  if (idx >= 0) list[idx] = reservation;
  else list.push(reservation);
  write(KEYS.reservations, list);
  syncReservations([reservation]);
}

// 手入力の予約に付ける新しいID。予約サイト由来のものと衝突しないよう manual: を付ける
export function newManualReservation(date: string): Reservation {
  const key = `manual:${uid()}`;
  return {
    id: key,
    neppanBookingId: key,
    source: MANUAL_RESERVATION_SOURCES[0],
    checkinDate: date,
    checkoutDate: addDays(date, 1),
    checkinTime: DEFAULT_CHECKIN_TIME,
    roomType: ROOM_TYPES[0],
    guestName: "",
    address: "",
    adults: 1,
    children: 0,
    infants: 0,
    pastStayCount: 0,
    note: "",
    status: "confirmed",
    paymentMethod: "prepaid",
    paymentAmount: 0,
  };
}

export function deleteReservation(id: string): void {
  write(KEYS.reservations, getReservations().filter((r) => r.id !== id));
  deleteRemote("reservations", { id });
}

// ---- 予約プラン（オーナーが設定画面で追加・削除する。名前のみ） ----
export function getReservationPlans(): ReservationPlan[] {
  return read<ReservationPlan[]>(KEYS.reservationPlans, []).sort(
    (a, b) => a.sortOrder - b.sortOrder
  );
}

function saveReservationPlans(list: ReservationPlan[]): void {
  write(KEYS.reservationPlans, list);
  syncReservationPlans(list);
}

export function addReservationPlan(name: string): ReservationPlan {
  const list = getReservationPlans();
  const max = list.reduce((m, p) => Math.max(m, p.sortOrder), 0);
  const plan: ReservationPlan = {
    id: `plan:${uid()}`,
    name: name.trim(),
    sortOrder: max + 1,
  };
  saveReservationPlans([...list, plan]);
  return plan;
}

export function deleteReservationPlan(id: string): void {
  write(KEYS.reservationPlans, getReservationPlans().filter((p) => p.id !== id));
  deleteRemote("reservation_plans", { id });
}

// プランIDから名前を引く（予約一覧の表示などで使う）
export function reservationPlanNameById(id?: string): string {
  if (!id) return "";
  return getReservationPlans().find((p) => p.id === id)?.name ?? "";
}

// ---- LOCOMO CAFE の営業時間（1日1件） ----
export function getCafeHours(): CafeHours[] {
  return read<CafeHours[]>(KEYS.cafeHours, []);
}

export function cafeHoursOn(date: string): CafeHours | null {
  return getCafeHours().find((c) => c.date === date) ?? null;
}

function saveCafeHours(list: CafeHours[]): void {
  write(KEYS.cafeHours, list);
  syncCafeHours(list);
}

// その日の営業時間を保存する（同じ日付が既にあれば上書き、1日1件のため）
export function upsertCafeHours(hours: CafeHours): void {
  const list = getCafeHours().filter((c) => c.date !== hours.date || c.id === hours.id);
  const idx = list.findIndex((c) => c.id === hours.id);
  if (idx >= 0) list[idx] = hours;
  else list.push(hours);
  saveCafeHours(list);
}

export function newCafeHours(date: string): CafeHours {
  return {
    id: `cafe:${uid()}`,
    date,
    openTime: DEFAULT_CAFE_OPEN_TIME,
    closeTime: DEFAULT_CAFE_CLOSE_TIME,
    note: "",
  };
}

export function deleteCafeHours(id: string): void {
  write(KEYS.cafeHours, getCafeHours().filter((c) => c.id !== id));
  deleteRemote("cafe_hours", { id });
}

// ---- LOCOMO CAFEの発注（カフェ管理人 → オーナー） ----
export function getCafeOrders(): CafeOrder[] {
  return read<CafeOrder[]>(KEYS.cafeOrders, []).sort((a, b) =>
    a.createdAt < b.createdAt ? 1 : -1
  );
}

export function pendingCafeOrdersCount(): number {
  return getCafeOrders().filter((o) => o.status === "pending").length;
}

function saveCafeOrders(list: CafeOrder[]): void {
  write(KEYS.cafeOrders, list);
  syncCafeOrders(list);
}

export function addCafeOrder(
  userId: string,
  items: string,
  note: string,
  cafeDate?: string,
  deadline?: string,
  totalAmount?: number
): CafeOrder {
  const order: CafeOrder = {
    id: `cafeorder:${uid()}`,
    userId,
    items: items.trim(),
    note: note.trim(),
    status: "pending",
    createdAt: new Date().toISOString(),
    cafeDate,
    deadline,
    totalAmount,
  };
  saveCafeOrders([...getCafeOrders(), order]);
  return order;
}

// 対象のカフェ営業日・発注締切日をあとから設定/修正する
// （スキーマ追加前に作られた発注や、締切を手直ししたい場合に使う）
export function updateCafeOrderDeadline(
  id: string,
  cafeDate: string,
  deadline: string
): void {
  saveCafeOrders(
    getCafeOrders().map((o) => (o.id === id ? { ...o, cafeDate, deadline } : o))
  );
}

// ---- アプリ内通知（カフェの発注が新しく届いた） ----
function seenCafeOrdersKey(userId: string): string {
  return `sns_seen_cafe_orders_${userId}`;
}

// まだ確認していない、未対応のカフェの発注（カレンダー上部のバナー用）
export function getUnseenCafeOrders(userId: string): CafeOrder[] {
  const seen = read<string[]>(seenCafeOrdersKey(userId), []);
  return getCafeOrders().filter(
    (o) => o.status === "pending" && !seen.includes(o.id)
  );
}

// 未対応のカフェの発注をすべて「確認済み」にする
export function markCafeOrdersSeen(userId: string): void {
  const ids = getCafeOrders()
    .filter((o) => o.status === "pending")
    .map((o) => o.id);
  write(seenCafeOrdersKey(userId), ids);
}

// 未対応の発注を、発注締切日ごとにまとめる（カレンダー表示用）
export function pendingCafeOrdersByDeadline(): Record<string, CafeOrder[]> {
  const map: Record<string, CafeOrder[]> = {};
  for (const o of getCafeOrders()) {
    if (o.status !== "pending" || !o.deadline) continue;
    (map[o.deadline] ??= []).push(o);
  }
  return map;
}

// 対応済み⇄未対応を切り替える
export function toggleCafeOrderDone(id: string): void {
  saveCafeOrders(
    getCafeOrders().map((o) =>
      o.id === id
        ? o.status === "done"
          ? { ...o, status: "pending", doneAt: undefined }
          : { ...o, status: "done", doneAt: new Date().toISOString() }
        : o
    )
  );
}

export function deleteCafeOrder(id: string): void {
  write(KEYS.cafeOrders, getCafeOrders().filter((o) => o.id !== id));
  deleteRemote("cafe_orders", { id });
}

// カフェ管理人が、自分の発注の取り消しを依頼する（実際の削除はオーナーの承認後）
export function requestCancelCafeOrder(id: string): void {
  saveCafeOrders(
    getCafeOrders().map((o) => (o.id === id ? { ...o, cancelRequested: true } : o))
  );
}

// オーナーが取り消し依頼を承認する＝発注そのものを削除する
export function approveCancelCafeOrder(id: string): void {
  deleteCafeOrder(id);
}

// オーナーが取り消し依頼を却下する＝発注をそのまま残す
export function rejectCancelCafeOrder(id: string): void {
  saveCafeOrders(
    getCafeOrders().map((o) => (o.id === id ? { ...o, cancelRequested: false } : o))
  );
}

// ---- LOCOMO CAFEの発注商品マスタ ----
export function getCafeProducts(): CafeProduct[] {
  return read<CafeProduct[]>(KEYS.cafeProducts, []).sort(
    (a, b) => a.sortOrder - b.sortOrder
  );
}

function saveCafeProducts(list: CafeProduct[]): void {
  write(KEYS.cafeProducts, list);
  syncCafeProducts(list);
}

export function addCafeProduct(input: {
  name: string;
  supplier: string;
  unit: CafeProduct["unit"];
  leadDays: number;
  unitPrice?: number;
  priceQty?: number;
}): CafeProduct {
  const list = getCafeProducts();
  const max = list.reduce((m, p) => Math.max(m, p.sortOrder), 0);
  const product: CafeProduct = {
    id: `cafeproduct:${uid()}`,
    name: input.name.trim(),
    supplier: input.supplier.trim(),
    unit: input.unit,
    leadDays: input.leadDays,
    sortOrder: max + 1,
    unitPrice: input.unitPrice,
    priceQty: input.priceQty,
  };
  saveCafeProducts([...list, product]);
  return product;
}

export function updateCafeProduct(
  id: string,
  input: {
    name: string;
    supplier: string;
    unit: CafeProduct["unit"];
    leadDays: number;
    unitPrice?: number; // undefined なら単価を未設定に戻す
    priceQty?: number;
  }
): void {
  saveCafeProducts(
    getCafeProducts().map((p) =>
      p.id === id
        ? {
            ...p,
            name: input.name.trim(),
            supplier: input.supplier.trim(),
            unit: input.unit,
            leadDays: input.leadDays,
            unitPrice: input.unitPrice,
            priceQty: input.priceQty,
          }
        : p
    )
  );
}

export function deleteCafeProduct(id: string): void {
  write(KEYS.cafeProducts, getCafeProducts().filter((p) => p.id !== id));
  deleteRemote("cafe_products", { id });
}

// ---- LOCOMO CAFEの日報（1日1件） ----
// ---- レジの会計。通信に失敗しても消えないよう、まず端末の「未送信」に置いてから送る ----
function readUnsentSales(): CafeSale[] {
  return read<CafeSale[]>(KEYS.cafeSalesUnsent, []);
}

export function getCafeSales(): CafeSale[] {
  const byId = new Map(read<CafeSale[]>(KEYS.cafeSales, []).map((s) => [s.id, s]));
  for (const s of readUnsentSales()) byId.set(s.id, s);
  return [...byId.values()].sort((a, b) => (a.soldAt < b.soldAt ? 1 : -1));
}

// その日の、取り消されていない会計
export function activeCafeSalesOn(date: string): CafeSale[] {
  return getCafeSales().filter((s) => s.date === date && !s.voidedAt);
}

export function unsentCafeSalesCount(): number {
  return readUnsentSales().length;
}

function queueCafeSale(sale: CafeSale): void {
  write(KEYS.cafeSalesUnsent, [...readUnsentSales().filter((s) => s.id !== sale.id), sale]);
}

export function addCafeSale(input: {
  userId: string;
  date: string;
  items: CafeReportItem[];
  payment: CafePayment;
  received?: number;
}): CafeSale {
  // 注文番号は、その日の最後の番号の次（取り消した会計の番号は使い回さない）
  const orderNo =
    getCafeSales()
      .filter((s) => s.date === input.date)
      .reduce((max, s) => Math.max(max, s.orderNo ?? 0), 0) + 1;
  const sale: CafeSale = {
    // 複数の端末で会計しても重ならないIDにする
    id: `cafesale:${Date.now().toString(36)}-${uid()}${uid()}`,
    orderNo,
    prepared: input.items.map(() => 0),
    date: input.date,
    soldAt: new Date().toISOString(),
    userId: input.userId,
    items: input.items,
    total: input.items.reduce((sum, i) => sum + i.price * i.qty, 0),
    payment: input.payment,
    received: input.received,
  };
  queueCafeSale(sale);
  return sale;
}

// ---- 注文票（作り終えたか・渡したか） ----
// その日の注文票。注文番号がない会計（この機能の追加前のもの）は含めない
export function ticketsOn(date: string): CafeSale[] {
  return getCafeSales()
    .filter((s) => s.date === date && !s.voidedAt && s.orderNo !== undefined)
    .sort((a, b) => a.orderNo! - b.orderNo!);
}

// 今日の、まだ作り終えていない注文の数（タブの表示用）
export function openOrderCount(): number {
  return ticketsOn(todayStr()).filter((s) => !ticketMade(s)).length;
}

// 明細 n の「作った」数を変える
export function setMade(id: string, n: number, count: number): void {
  const sale = getCafeSales().find((s) => s.id === id);
  if (!sale || sale.voidedAt || !sale.items[n]) return;
  const prepared = sale.items.map((i, k) => Math.min(i.qty, Math.max(0, sale.prepared?.[k] ?? 0)));
  prepared[n] = Math.min(sale.items[n].qty, Math.max(0, count));
  queueCafeSale({ ...sale, prepared });
}

export function setServed(id: string, served: boolean): void {
  const sale = getCafeSales().find((s) => s.id === id);
  if (!sale || sale.voidedAt) return;
  queueCafeSale({ ...sale, servedAt: served ? new Date().toISOString() : undefined });
}

// 会計の取り消し（記録は残す）
export function voidCafeSale(id: string): void {
  const sale = getCafeSales().find((s) => s.id === id);
  if (!sale || sale.voidedAt) return;
  queueCafeSale({ ...sale, voidedAt: new Date().toISOString() });
}

let flushing: Promise<void> | null = null;

// 未送信の会計を送る。送れたものだけを未送信から外す（同時に何度呼んでも1回だけ動く）。
export function flushCafeSales(): Promise<void> {
  flushing ??= (async () => {
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const sale of readUnsentSales()) {
        if (!(await upsertCafeSale(sale))) continue;
        progressed = true;
        write(KEYS.cafeSales, [
          ...read<CafeSale[]>(KEYS.cafeSales, []).filter((s) => s.id !== sale.id),
          sale,
        ]);
        // 送っている間に取り消された場合は、未送信に残して次の周回で送り直す
        write(
          KEYS.cafeSalesUnsent,
          readUnsentSales().filter((s) => JSON.stringify(s) !== JSON.stringify(sale))
        );
      }
    }
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

// 会計の明細を、商品（名前・価格）ごとにまとめる
export function summarizeSales(sales: CafeSale[]): CafeReportItem[] {
  const map = new Map<string, CafeReportItem>();
  for (const s of sales)
    for (const i of s.items) {
      // セットは、中身が違えば別の行にする
      const key = `${i.menuId}|${i.name}|${i.price}|${JSON.stringify(i.parts ?? null)}`;
      const cur = map.get(key);
      if (cur) cur.qty += i.qty;
      else map.set(key, { ...i });
    }
  return [...map.values()];
}

// 日報。レジの記録がある日は、売れた商品と売上をレジの会計に置き換えて返す
// （サーバー側でも同じ集計をするが、未送信の会計もすぐ反映されるようにここでも計算する）。
export function getCafeReports(): CafeReport[] {
  const byDate = new Map(readCafeReports().map((r) => [r.date, r]));
  const salesByDate = new Map<string, CafeSale[]>();
  for (const s of getCafeSales()) salesByDate.set(s.date, [...(salesByDate.get(s.date) ?? []), s]);

  for (const [date, list] of salesByDate) {
    const base = byDate.get(date);
    const active = list.filter((s) => !s.voidedAt);
    if (active.length > 0) {
      const items = summarizeSales(active);
      byDate.set(date, {
        ...(base ?? {
          id: cafeReportId(date),
          date,
          userId: list[0].userId,
          expenses: [],
          note: "",
          updatedAt: list[0].soldAt,
        }),
        items,
        sales: items.reduce((sum, i) => sum + i.price * i.qty, 0),
        fromRegister: true,
        manualItems: base?.fromRegister ? base.manualItems : base?.items,
        manualSales: base?.fromRegister ? base.manualSales : base?.sales,
      });
    } else if (base?.fromRegister) {
      // 会計をすべて取り消した日は、レジを使う前の手入力に戻す
      byDate.set(date, {
        ...base,
        items: base.manualItems ?? [],
        sales: base.manualSales ?? 0,
        fromRegister: false,
      });
    }
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

function readCafeReports(): CafeReport[] {
  return read<CafeReport[]>(KEYS.cafeReports, []);
}

// 日報のID。サーバーがレジの会計から日報を作るときと同じ形にする（同じ日の日報が2件にならないように）
function cafeReportId(date: string): string {
  return `cafereport:${getOrgId()}:${date}`;
}

export function cafeReportOn(date: string): CafeReport | null {
  return getCafeReports().find((r) => r.date === date) ?? null;
}

// 同じ日の日報があれば上書き（IDは引き継ぐ）、なければ新規作成する。
// 売上は「価格×数量」の合計。レジの記録がある日は、売れた商品はレジの会計を使う。
// 新規作成できるのは、カフェの営業時間が登録されている日か、レジの記録がある日。
// 戻り値の isNew は、初めて記入したかどうか（オーナーへの通知を最初の1回だけにするため）。
export function saveCafeReport(input: {
  userId: string;
  date: string;
  items: CafeReportItem[];
  expenses?: CafeReportExpense[];
  note: string;
}): { ok: true; isNew: boolean } | { ok: false; error: string } {
  const list = readCafeReports();
  const base = list.find((r) => r.date === input.date);
  const existing = cafeReportOn(input.date);
  if (!existing && !cafeHoursOn(input.date))
    return { ok: false, error: "この日はカフェの営業登録もレジの記録もないため、日報を作成できません" };
  const register = activeCafeSalesOn(input.date).length > 0 || !!existing?.fromRegister;
  const items = register ? existing!.items : input.items.filter((i) => i.qty > 0);
  // その日の営業時間・メモをカレンダーの登録から写す（登録がなければ、すでにある日報の分を残す）
  const hours = cafeHoursOn(input.date);
  const report: CafeReport = {
    id: base?.id ?? cafeReportId(input.date),
    date: input.date,
    userId: input.userId,
    items,
    sales: items.reduce((sum, i) => sum + i.price * i.qty, 0),
    // 金額0円の行は保存しない。未指定のときは、すでにある日報の経費を残す
    expenses: input.expenses
      ? input.expenses.filter((e) => e.amount > 0)
      : (existing?.expenses ?? []),
    note: input.note.trim(),
    openTime: hours?.openTime ?? existing?.openTime,
    closeTime: hours?.closeTime ?? existing?.closeTime,
    hoursNote: hours ? hours.note || undefined : existing?.hoursNote,
    fromRegister: register,
    manualItems: register ? existing?.manualItems : undefined,
    manualSales: register ? existing?.manualSales : undefined,
    updatedAt: new Date().toISOString(),
  };
  const next = base ? list.map((r) => (r.id === base.id ? report : r)) : [...list, report];
  write(KEYS.cafeReports, next);
  syncCafeReports([report]); // ほかの日の日報を古い内容で上書きしないよう、この日の分だけ送る
  const isNew = !base || (!!base.fromRegister && !base.note && !base.expenses?.length);
  return { ok: true, isNew };
}

export function deleteCafeReport(id: string): void {
  write(KEYS.cafeReports, readCafeReports().filter((r) => r.id !== id));
  deleteRemote("cafe_reports", { id });
}

// ---- 日報の経費の項目（仕入れ・ガス代など）。日報で選ぶ候補 ----
export function getCafeExpenseItems(): CafeExpenseItem[] {
  return read<CafeExpenseItem[]>(KEYS.cafeExpenseItems, []).sort(
    (a, b) => a.sortOrder - b.sortOrder
  );
}

function saveCafeExpenseItems(list: CafeExpenseItem[]): void {
  write(KEYS.cafeExpenseItems, list);
  syncCafeExpenseItems(list);
}

export function addCafeExpenseItem(name: string): CafeExpenseItem {
  const list = getCafeExpenseItems();
  const max = list.reduce((m, i) => Math.max(m, i.sortOrder), 0);
  const item: CafeExpenseItem = { id: `cafeexp:${uid()}`, name: name.trim(), sortOrder: max + 1 };
  saveCafeExpenseItems([...list, item]);
  return item;
}

export function updateCafeExpenseItem(id: string, name: string): void {
  saveCafeExpenseItems(
    getCafeExpenseItems().map((i) => (i.id === id ? { ...i, name: name.trim() } : i))
  );
}

export function deleteCafeExpenseItem(id: string): void {
  write(KEYS.cafeExpenseItems, getCafeExpenseItems().filter((i) => i.id !== id));
  deleteRemote("cafe_expense_items", { id });
}

// ---- LOCOMO CAFEの販売商品（メニュー）。日報で売れた商品を入力するときの選択肢 ----
export function getCafeMenuItems(): CafeMenuItem[] {
  return read<CafeMenuItem[]>(KEYS.cafeMenuItems, []).sort(
    (a, b) => a.sortOrder - b.sortOrder
  );
}

function saveCafeMenuItems(list: CafeMenuItem[]): void {
  write(KEYS.cafeMenuItems, list);
  syncCafeMenuItems(list);
}

export function addCafeMenuItem(input: {
  name: string;
  price: number;
  category?: CafeMenuCategory;
  chooseTemp?: boolean;
  components?: CafeMenuItem["components"];
  variants?: string[];
}): CafeMenuItem {
  const list = getCafeMenuItems();
  const max = list.reduce((m, i) => Math.max(m, i.sortOrder), 0);
  const item: CafeMenuItem = {
    id: `cafemenu:${uid()}`,
    name: input.name.trim(),
    price: input.price,
    sortOrder: max + 1,
    category: input.category,
    chooseTemp: input.chooseTemp ?? false,
    components: input.components ?? [],
    variants: input.variants ?? [],
  };
  saveCafeMenuItems([...list, item]);
  return item;
}

export function updateCafeMenuItem(
  id: string,
  // category が undefined なら未分類。chooseTemp・components・variants を省くと今の設定のまま
  input: {
    name: string;
    price: number;
    category?: CafeMenuCategory;
    chooseTemp?: boolean;
    components?: CafeMenuItem["components"];
    variants?: string[];
  }
): void {
  saveCafeMenuItems(
    getCafeMenuItems().map((i) =>
      i.id === id
        ? {
            ...i,
            name: input.name.trim(),
            price: input.price,
            category: input.category,
            chooseTemp: input.chooseTemp ?? i.chooseTemp,
            components: input.components ?? i.components,
            variants: input.variants ?? i.variants,
          }
        : i
    )
  );
}

// 商品を targetId の位置へ移動する（ほかの商品は1つずつずれる）。レジと日報の並び順になる。
export function moveCafeMenuItem(id: string, targetId: string): void {
  const list = getCafeMenuItems();
  const from = list.findIndex((i) => i.id === id);
  const to = list.findIndex((i) => i.id === targetId);
  if (from < 0 || to < 0 || from === to) return;
  const [moving] = list.splice(from, 1);
  list.splice(to, 0, moving);
  saveCafeMenuItems(list.map((i, n) => ({ ...i, sortOrder: n + 1 })));
}

export function deleteCafeMenuItem(id: string): void {
  write(KEYS.cafeMenuItems, getCafeMenuItems().filter((i) => i.id !== id));
  deleteRemote("cafe_menu_items", { id });
}

// ---- シフトのコマ（勤務パターン）。管理者が設定画面で編集する ----
export function getShiftTemplates(): ShiftTemplate[] {
  return read<ShiftTemplate[]>(KEYS.shiftTemplates, []).sort(
    (a, b) => a.sortOrder - b.sortOrder
  );
}

// コマIDから業務名を引く（稼働可能日の表示などで使う）
export function shiftTemplateNameById(id: string): string {
  return getShiftTemplates().find((t) => t.id === id)?.name ?? id;
}

function saveShiftTemplates(list: ShiftTemplate[]): void {
  write(KEYS.shiftTemplates, list);
  syncShiftTemplates(list);
}

export function upsertShiftTemplate(template: ShiftTemplate): void {
  const list = getShiftTemplates();
  const idx = list.findIndex((t) => t.id === template.id);
  if (idx >= 0) list[idx] = template;
  else list.push(template);
  saveShiftTemplates(list);
}

export function newShiftTemplate(): ShiftTemplate {
  const max = getShiftTemplates().reduce((m, t) => Math.max(m, t.sortOrder), 0);
  return {
    id: `slot:${uid()}`,
    name: "",
    timings: ["checkin"],
    startTime: "09:00",
    endTime: "12:00",
    sortOrder: max + 1,
  };
}

// 初期設定として標準のコマをまとめて作る（設定画面のボタンから呼ぶ）
export function seedDefaultShiftTemplates(): void {
  if (getShiftTemplates().length > 0) return;
  saveShiftTemplates(
    DEFAULT_SHIFT_TEMPLATES.map((t) => ({ ...t, id: `slot:${uid()}` }))
  );
}

export function deleteShiftTemplate(id: string): void {
  write(KEYS.shiftTemplates, getShiftTemplates().filter((t) => t.id !== id));
  deleteRemote("shift_templates", { id });
}

// ---- 出退勤打刻 ----
export function getTimeClocks(): TimeClock[] {
  return read<TimeClock[]>(KEYS.timeClocks, []);
}

function saveTimeClocks(list: TimeClock[]): void {
  write(KEYS.timeClocks, list);
  syncTimeClocks(list);
}

export function timeClockFor(userId: string, date: string): TimeClock | null {
  return (
    getTimeClocks().find((t) => t.userId === userId && t.date === date) ?? null
  );
}

// その日にその人が担当する予定（シフトが入っている日だけ打刻できるようにするため）
export function eventsForUserOn(userId: string, date: string): ScheduleEvent[] {
  return getEvents().filter(
    (e) => e.date === date && e.assigneeIds.includes(userId)
  );
}

// 自分の直近の打刻履歴（新しい順）
export function timeClocksForUser(userId: string, limit = 14): TimeClock[] {
  return getTimeClocks()
    .filter((t) => t.userId === userId)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, limit);
}

export function clockIn(userId: string): TimeClock {
  const date = today();
  const list = getTimeClocks();
  const idx = list.findIndex((t) => t.userId === userId && t.date === date);
  const now = new Date().toISOString();
  let rec: TimeClock;
  if (idx >= 0) {
    rec = { ...list[idx], clockIn: list[idx].clockIn ?? now };
    list[idx] = rec;
  } else {
    rec = { id: uid(), userId, date, clockIn: now };
    list.push(rec);
  }
  saveTimeClocks(list);
  return rec;
}

export function clockOut(userId: string): TimeClock {
  const date = today();
  const list = getTimeClocks();
  const idx = list.findIndex((t) => t.userId === userId && t.date === date);
  const now = new Date().toISOString();
  let rec: TimeClock;
  if (idx >= 0) {
    rec = { ...list[idx], clockOut: now };
    list[idx] = rec;
  } else {
    rec = { id: uid(), userId, date, clockOut: now };
    list.push(rec);
  }
  saveTimeClocks(list);
  return rec;
}

// ---- シフト(予定)ごとの業務チェックリスト ----
export function getChecklistItems(eventId: string): ChecklistItem[] {
  return read<ChecklistItem[]>(KEYS.checklistItems, []).filter(
    (c) => c.eventId === eventId
  );
}

function saveChecklistItems(list: ChecklistItem[]): void {
  write(KEYS.checklistItems, list);
  syncChecklistItems(list);
}

export function addChecklistItem(eventId: string, text: string): ChecklistItem | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const all = read<ChecklistItem[]>(KEYS.checklistItems, []);
  const item: ChecklistItem = { id: uid(), eventId, text: trimmed, done: false };
  all.push(item);
  saveChecklistItems(all);
  return item;
}

export function toggleChecklistItem(id: string): void {
  const all = read<ChecklistItem[]>(KEYS.checklistItems, []);
  saveChecklistItems(all.map((c) => (c.id === id ? { ...c, done: !c.done } : c)));
}

export function deleteChecklistItem(id: string): void {
  const all = read<ChecklistItem[]>(KEYS.checklistItems, []).filter((c) => c.id !== id);
  write(KEYS.checklistItems, all);
  deleteRemote("shift_checklist_items", { id });
}

// ---- 申し送り・引き継ぎメモ ----
export function getHandoverNotes(): HandoverNote[] {
  return read<HandoverNote[]>(KEYS.handoverNotes, []);
}

export function handoverNotesOn(date: string): HandoverNote[] {
  return getHandoverNotes()
    .filter((n) => n.date === date)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
}

function saveHandoverNotes(list: HandoverNote[]): void {
  write(KEYS.handoverNotes, list);
  syncHandoverNotes(list);
}

export function addHandoverNote(
  date: string,
  userId: string,
  text: string
): HandoverNote | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const note: HandoverNote = {
    id: uid(),
    date,
    userId,
    text: trimmed,
    createdAt: new Date().toISOString(),
  };
  saveHandoverNotes([...getHandoverNotes(), note]);
  return note;
}

export function deleteHandoverNote(id: string): void {
  write(KEYS.handoverNotes, getHandoverNotes().filter((n) => n.id !== id));
  deleteRemote("handover_notes", { id });
}

// ---- 遅刻・欠勤の連絡（UIは廃止済み。メンバー削除時のクリーンアップ用に読み取りのみ残す） ----
export function getAttendanceAlerts(): AttendanceAlert[] {
  return read<AttendanceAlert[]>(KEYS.attendanceAlerts, []);
}

// ---- 通知スケジュール（毎月◯日◯時に指定したメンバーへリマインド通知を送る設定） ----
// 実際の送信は Edge Function が pg_cron から定期的に呼び出して行う。
// ここではオーナーが設定を作成・編集・削除するだけ。
export function getNotificationSchedules(): NotificationSchedule[] {
  return read<NotificationSchedule[]>(KEYS.notificationSchedules, []);
}

function saveNotificationSchedules(list: NotificationSchedule[]): void {
  write(KEYS.notificationSchedules, list);
  syncNotificationSchedules(list);
}

export function newNotificationSchedule(): NotificationSchedule {
  return {
    id: `notif:${uid()}`,
    name: "",
    message: "稼働可能日の入力をお願いします。",
    recipientMode: "all",
    recipientIds: [],
    dayOfMonth: 25,
    hour: 9,
    minute: 0,
    enabled: true,
  };
}

export function upsertNotificationSchedule(schedule: NotificationSchedule): void {
  const list = getNotificationSchedules();
  const idx = list.findIndex((s) => s.id === schedule.id);
  if (idx >= 0) list[idx] = schedule;
  else list.push(schedule);
  saveNotificationSchedules(list);
}

export function deleteNotificationSchedule(id: string): void {
  write(
    KEYS.notificationSchedules,
    getNotificationSchedules().filter((s) => s.id !== id)
  );
  deleteRemote("notification_schedules", { id });
}
