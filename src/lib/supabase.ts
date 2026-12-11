import { createClient } from '@supabase/supabase-js'
import type {
  AppRequest,
  AttendanceAlert,
  Availability,
  CafeExpenseItem,
  CafeHours,
  CafeMenuItem,
  CafeOrder,
  CafeProduct,
  CafeReport,
  CafeSale,
  ChecklistItem,
  CommentTemplate,
  EventApproval,
  HandoverNote,
  NotificationSchedule,
  PayConfirmation,
  Recipient,
  Reservation,
  ReservationPlan,
  ScheduleEvent,
  ShiftTemplate,
  TimeClock,
  User,
} from '../types'
import { DEFAULT_CAFE_OPEN_TIME, DEFAULT_CAFE_CLOSE_TIME } from '../types'

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL as string,
  import.meta.env.VITE_SUPABASE_ANON_KEY as string,
)

// ---- 現在の組織コンテキスト（ログイン後に AppShell がセット） ----
let CURRENT_ORG_ID: string | null = null;
export function getOrgId(): string | null {
  return CURRENT_ORG_ID;
}
export function setOrgId(id: string | null): void {
  CURRENT_ORG_ID = id;
}

// ---- App ↔ DB transformers ----

const toDbUser = (u: User) => ({
  id: u.id,
  name: u.name,
  password: u.password,
  role: u.role,
  hourly_rate: u.hourlyRate,
  postal_code: u.postalCode ?? null,
  address: u.address ?? null,
  phone: u.phone ?? null,
  email: u.email ?? null,
  stamp_text: u.stamp?.text ?? null,
  stamp_shape: u.stamp?.shape ?? null,
  stamp_orientation: u.stamp?.orientation ?? null,
  stamp_font: u.stamp?.font ?? null,
})

const fromDbUser = (r: any): User => ({
  id: r.id,
  name: r.name,
  password: r.password,
  role: r.role,
  hourlyRate: r.hourly_rate ?? 0,
  postalCode: r.postal_code ?? undefined,
  address: r.address ?? undefined,
  phone: r.phone ?? undefined,
  email: r.email ?? undefined,
  stamp: r.stamp_text
    ? {
        text: r.stamp_text,
        shape: r.stamp_shape ?? 'circle',
        orientation: r.stamp_orientation ?? 'vertical',
        font: r.stamp_font ?? 'mincho',
      }
    : undefined,
})

const toDbEvent = (e: ScheduleEvent) => ({
  id: e.id,
  date: e.date,
  type: e.type,
  title: e.title,
  location: e.location,
  assignee_ids: e.assigneeIds,
  start_time: e.start,
  end_time: e.end,
  note: e.note,

})

const fromDbEvent = (r: any): ScheduleEvent => ({
  id: r.id,
  date: r.date,
  type: r.type,
  title: r.title,
  location: r.location,
  assigneeIds: r.assignee_ids ?? [],
  start: r.start_time,
  end: r.end_time,
  note: r.note,

})

const toDbAvail = (a: Availability) => ({
  user_id: a.userId,
  date: a.date,
  slots: a.slots,
  comment: a.comment,
})

const fromDbAvail = (r: any): Availability => ({
  userId: r.user_id,
  date: r.date,
  slots: r.slots ?? [],
  comment: r.comment ?? '',
})

const toDbRequest = (r: AppRequest) => ({
  id: r.id,
  date: r.date,
  from_user_id: r.fromUserId,
  to_user_id: r.toUserId,
  type: r.type,
  title: r.title,
  location: r.location,
  start_time: r.start,
  end_time: r.end,
  note: r.note,
  status: r.status,
})

const fromDbRequest = (r: any): AppRequest => ({
  id: r.id,
  date: r.date,
  fromUserId: r.from_user_id,
  toUserId: r.to_user_id,
  type: r.type,
  title: r.title,
  location: r.location,
  start: r.start_time,
  end: r.end_time,
  note: r.note,
  status: r.status,
})

const toDbPayConf = (p: PayConfirmation) => ({
  id: p.id,
  user_id: p.userId,
  quarter: p.quarter,
  amount: p.amount,
  hours: p.hours,
  work_amount: p.workAmount,
  video_amount: p.videoAmount,
  note: p.note ?? null,
  status: p.status,
  requested_at: p.requestedAt,
  confirmed_at: p.confirmedAt ?? null,
  approved_at: p.approvedAt ?? null,
})

const fromDbPayConf = (r: any): PayConfirmation => ({
  id: r.id,
  userId: r.user_id,
  quarter: r.quarter,
  amount: r.amount ?? 0,
  hours: r.hours ?? 0,
  workAmount: r.work_amount ?? 0,
  videoAmount: r.video_amount ?? 0,
  note: r.note ?? undefined,
  status: r.status,
  requestedAt: r.requested_at,
  confirmedAt: r.confirmed_at ?? undefined,
  approvedAt: r.approved_at ?? undefined,
})

const toDbRecipient = (r: Recipient) => ({
  id: r.id,
  user_id: r.userId,
  name: r.name,
  type: r.type,
})

const fromDbRecipient = (r: any): Recipient => ({
  id: r.id,
  userId: r.user_id,
  name: r.name,
  type: r.type,
})

const toDbTemplate = (t: CommentTemplate) => ({
  id: t.id,
  user_id: t.userId,
  text: t.text,
})

const fromDbTemplate = (r: any): CommentTemplate => ({
  id: r.id,
  userId: r.user_id,
  text: r.text,
})


const toDbEventApproval = (a: EventApproval) => ({
  id: a.id,
  event_id: a.eventId,
  user_id: a.userId,
  hours: a.hours,
  amount: a.amount,
  note: a.note ?? null,
  work_amount: a.workAmount ?? null,
  expense: a.expense ?? null,
  extra_items: a.extraItems ?? null,
  status: a.status,
  requested_at: a.requestedAt,
  approved_at: a.approvedAt ?? null,
})

const fromDbEventApproval = (r: any): EventApproval => ({
  id: r.id,
  eventId: r.event_id,
  userId: r.user_id,
  hours: r.hours ?? 0,
  amount: r.amount ?? 0,
  note: r.note ?? undefined,
  workAmount: r.work_amount ?? undefined,
  expense: r.expense ?? undefined,
  extraItems: r.extra_items ?? undefined,
  status: r.status,
  requestedAt: r.requested_at,
  approvedAt: r.approved_at ?? undefined,
})

const toDbTimeClock = (t: TimeClock) => ({
  id: t.id,
  user_id: t.userId,
  date: t.date,
  clock_in: t.clockIn ?? null,
  clock_out: t.clockOut ?? null,
})

const fromDbTimeClock = (r: any): TimeClock => ({
  id: r.id,
  userId: r.user_id,
  date: r.date,
  clockIn: r.clock_in ?? undefined,
  clockOut: r.clock_out ?? undefined,
})

const toDbChecklistItem = (c: ChecklistItem) => ({
  id: c.id,
  event_id: c.eventId,
  text: c.text,
  done: c.done,
})

const fromDbChecklistItem = (r: any): ChecklistItem => ({
  id: r.id,
  eventId: r.event_id,
  text: r.text,
  done: r.done ?? false,
})

const toDbHandoverNote = (n: HandoverNote) => ({
  id: n.id,
  date: n.date,
  user_id: n.userId,
  text: n.text,
  created_at: n.createdAt,
})

const fromDbHandoverNote = (r: any): HandoverNote => ({
  id: r.id,
  date: r.date,
  userId: r.user_id,
  text: r.text,
  createdAt: r.created_at ?? '',
})

const toDbAttendanceAlert = (a: AttendanceAlert) => ({
  id: a.id,
  user_id: a.userId,
  date: a.date,
  kind: a.kind,
  note: a.note,
  created_at: a.createdAt,
})

const fromDbAttendanceAlert = (r: any): AttendanceAlert => ({
  id: r.id,
  userId: r.user_id,
  date: r.date,
  kind: r.kind,
  note: r.note ?? '',
  createdAt: r.created_at ?? '',
})

// 宿泊予約（予約サイトからのメール連携ぶんと、管理者がカレンダーで手入力したぶん）
const toDbReservation = (r: Reservation) => ({
  id: r.id,
  neppan_booking_id: r.neppanBookingId,
  source: r.source,
  checkin_date: r.checkinDate,
  checkout_date: r.checkoutDate,
  checkin_time: r.checkinTime,
  room_type: r.roomType,
  guest_name: r.guestName,
  address: r.address,
  adults: r.adults,
  children: r.children,
  infants: r.infants,
  past_stay_count: r.pastStayCount,
  note: r.note,
  status: r.status,
  payment_method: r.paymentMethod ?? null,
  payment_amount: r.paymentAmount ?? null,
  plan_id: r.planId ?? null,
  // メール連携の列は、メール連携の予約だけに付ける（手入力の予約には付けず、
  // DBに列を追加する前でも手入力の保存が動くようにする）
  ...(r.extSite || r.mailManaged || r.unconfirmed
    ? {
        guest_kana: r.guestKana ?? null,
        children_total: r.childrenTotal ?? null,
        unconfirmed: r.unconfirmed ?? [],
        needs_review: r.needsReview ?? false,
        review_reason: r.reviewReason ?? null,
      }
    : {}),
})

const fromDbReservation = (r: any): Reservation => ({
  id: r.id,
  neppanBookingId: r.neppan_booking_id,
  source: r.source ?? 'other',
  checkinDate: r.checkin_date,
  checkoutDate: r.checkout_date,
  checkinTime: r.checkin_time ?? '15:00',
  roomType: r.room_type ?? '',
  guestName: r.guest_name ?? '',
  address: r.address ?? '',
  adults: r.adults ?? 0,
  children: r.children ?? 0,
  infants: r.infants ?? 0,
  pastStayCount: r.past_stay_count ?? 0,
  note: r.note ?? '',
  status: r.status ?? 'confirmed',
  paymentMethod: r.payment_method ?? undefined,
  paymentAmount: r.payment_amount ?? undefined,
  planId: r.plan_id ?? undefined,
  mailManaged: r.mail_managed ?? undefined,
  extSite: r.ext_site ?? undefined,
  extBookingNo: r.ext_booking_no ?? undefined,
  guestKana: r.guest_kana ?? undefined,
  planName: r.plan_name ?? undefined,
  totalAmount: r.total_amount ?? undefined,
  mailNote: r.mail_note ?? undefined,
  childrenTotal: r.children_total ?? undefined,
  unconfirmed: Array.isArray(r.unconfirmed) ? r.unconfirmed : undefined,
  needsReview: r.needs_review ?? undefined,
  reviewReason: r.review_reason ?? undefined,
  mailSentAt: r.mail_sent_at ?? undefined,
})

const toDbReservationPlan = (p: ReservationPlan) => ({
  id: p.id,
  name: p.name,
  sort_order: p.sortOrder,
})

const fromDbReservationPlan = (p: any): ReservationPlan => ({
  id: p.id,
  name: p.name ?? '',
  sortOrder: p.sort_order ?? 0,
})

const toDbCafeHours = (c: CafeHours) => ({
  id: c.id,
  date: c.date,
  open_time: c.openTime,
  close_time: c.closeTime,
  note: c.note,
})

const fromDbCafeHours = (c: any): CafeHours => ({
  id: c.id,
  date: c.date,
  openTime: c.open_time ?? DEFAULT_CAFE_OPEN_TIME,
  closeTime: c.close_time ?? DEFAULT_CAFE_CLOSE_TIME,
  note: c.note ?? '',
})

const toDbCafeOrder = (o: CafeOrder) => ({
  id: o.id,
  user_id: o.userId,
  items: o.items,
  note: o.note,
  status: o.status,
  created_at: o.createdAt,
  done_at: o.doneAt ?? null,
  cafe_date: o.cafeDate ?? null,
  deadline: o.deadline ?? null,
  cancel_requested: o.cancelRequested ?? false,
  total_amount: o.totalAmount ?? null,
})

const fromDbCafeOrder = (o: any): CafeOrder => ({
  id: o.id,
  userId: o.user_id,
  items: o.items ?? '',
  note: o.note ?? '',
  status: o.status === 'done' ? 'done' : 'pending',
  createdAt: o.created_at ?? new Date().toISOString(),
  doneAt: o.done_at ?? undefined,
  cancelRequested: o.cancel_requested ?? false,
  cafeDate: o.cafe_date ?? undefined,
  deadline: o.deadline ?? undefined,
  totalAmount: o.total_amount ?? undefined,
})

const toDbCafeProduct = (p: CafeProduct) => ({
  id: p.id,
  name: p.name,
  supplier: p.supplier,
  unit: p.unit,
  lead_days: p.leadDays,
  sort_order: p.sortOrder,
  unit_price: p.unitPrice ?? null,
  price_qty: p.priceQty ?? null,
})

const fromDbCafeProduct = (p: any): CafeProduct => ({
  id: p.id,
  name: p.name ?? '',
  supplier: p.supplier ?? '',
  unit: p.unit === '個' ? '個' : 'g',
  leadDays: p.lead_days ?? 1,
  sortOrder: p.sort_order ?? 0,
  unitPrice: p.unit_price == null ? undefined : Number(p.unit_price),
  priceQty: p.price_qty == null ? undefined : Number(p.price_qty),
})

const toDbCafeMenuItem = (m: CafeMenuItem) => ({
  id: m.id,
  name: m.name,
  price: m.price,
  sort_order: m.sortOrder,
  category: m.category ?? null,
  choose_temp: m.chooseTemp ?? false,
  components: m.components ?? [],
  variants: m.variants ?? [],
})

const fromDbCafeMenuItem = (m: any): CafeMenuItem => ({
  id: m.id,
  name: m.name ?? '',
  price: Number(m.price ?? 0),
  sortOrder: m.sort_order ?? 0,
  category: ['drink', 'food', 'set'].includes(m.category) ? m.category : undefined,
  chooseTemp: !!m.choose_temp,
  components: Array.isArray(m.components) ? m.components : [],
  variants: Array.isArray(m.variants) ? m.variants : [],
})

const toDbCafeExpenseItem = (e: CafeExpenseItem) => ({
  id: e.id,
  name: e.name,
  sort_order: e.sortOrder,
})

const fromDbCafeExpenseItem = (e: any): CafeExpenseItem => ({
  id: e.id,
  name: e.name ?? '',
  sortOrder: e.sort_order ?? 0,
})

const toDbCafeReport = (r: CafeReport) => ({
  id: r.id,
  date: r.date,
  user_id: r.userId || null,
  items: r.items,
  sales: r.sales,
  expenses: r.expenses ?? [],
  note: r.note,
  open_time: r.openTime ?? null,
  close_time: r.closeTime ?? null,
  hours_note: r.hoursNote ?? null,
  from_register: r.fromRegister ?? false,
  updated_at: r.updatedAt,
})

const fromDbCafeReport = (r: any): CafeReport => ({
  id: r.id,
  date: r.date,
  userId: r.user_id ?? '',
  items: Array.isArray(r.items) ? r.items : [],
  sales: r.sales ?? 0,
  expenses: Array.isArray(r.expenses) ? r.expenses : [],
  note: r.note ?? '',
  openTime: r.open_time ?? undefined,
  closeTime: r.close_time ?? undefined,
  hoursNote: r.hours_note || undefined,
  fromRegister: r.from_register ?? false,
  manualItems: Array.isArray(r.manual_items) ? r.manual_items : undefined,
  manualSales: r.manual_sales ?? undefined,
  updatedAt: r.updated_at ?? new Date().toISOString(),
})

const toDbCafeSale = (s: CafeSale) => ({
  id: s.id,
  date: s.date,
  sold_at: s.soldAt,
  user_id: s.userId || null,
  items: s.items,
  total: s.total,
  payment: s.payment,
  received: s.received ?? null,
  voided_at: s.voidedAt ?? null,
  order_no: s.orderNo ?? null,
  prepared: s.prepared ?? [],
  served_at: s.servedAt ?? null,
})

const fromDbCafeSale = (s: any): CafeSale => ({
  id: s.id,
  date: s.date,
  soldAt: new Date(s.sold_at).toISOString(),
  userId: s.user_id ?? '',
  items: Array.isArray(s.items) ? s.items : [],
  total: s.total ?? 0,
  payment: (['cash', 'qr', 'card'].includes(s.payment) ? s.payment : 'other') as CafeSale['payment'],
  received: s.received ?? undefined,
  voidedAt: s.voided_at ? new Date(s.voided_at).toISOString() : undefined,
  orderNo: s.order_no ?? undefined,
  prepared: Array.isArray(s.prepared) ? s.prepared : [],
  servedAt: s.served_at ? new Date(s.served_at).toISOString() : undefined,
})

// レジの会計1件を保存する。成否を返す（失敗した会計は端末に残して送り直すため）。
export async function upsertCafeSale(sale: CafeSale): Promise<boolean> {
  if (!CURRENT_ORG_ID) return false
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 10000) // 通信が止まったままにならないよう打ち切る
  try {
    const { error } = await supabase
      .from('cafe_sales')
      .upsert({ ...toDbCafeSale(sale), org_id: CURRENT_ORG_ID }, { onConflict: 'id' })
      .abortSignal(ctrl.signal)
    if (error) console.error('[sync] cafe_sales の保存に失敗しました:', error.message)
    return !error
  } catch (e) {
    console.error('[sync] cafe_sales の保存に失敗しました:', e)
    return false
  } finally {
    clearTimeout(timer)
  }
}

// レジの会計は件数が多くなるので、直近2か月分だけを読み込む（1回の取得は1000件までのため分けて取得する）。
// それより前の日の売上は、日報に集計済みの値が残っている。
async function fetchRecentCafeSales(): Promise<{ data: any[] | null; error: { message: string } | null }> {
  const since = new Date()
  since.setDate(since.getDate() - 62)
  const cutoff = `${since.getFullYear()}-${String(since.getMonth() + 1).padStart(2, '0')}-${String(since.getDate()).padStart(2, '0')}`
  const all: any[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('cafe_sales')
      .select('*')
      .gte('date', cutoff)
      .order('id')
      .range(from, from + 999)
    if (error) return { data: null, error }
    all.push(...(data ?? []))
    if (!data || data.length < 1000) return { data: all, error: null }
  }
}

const toDbShiftTemplate = (t: ShiftTemplate) => ({
  id: t.id,
  name: t.name,
  timing: t.timings.join(','),
  start_time: t.startTime,
  end_time: t.endTime,
  sort_order: t.sortOrder,
  required_staff: t.requiredStaff ?? null,
})

const fromDbShiftTemplate = (t: any): ShiftTemplate => ({
  id: t.id,
  name: t.name ?? '',
  timings: (t.timing ? String(t.timing).split(',').filter(Boolean) : ['checkin']) as ShiftTemplate['timings'],
  startTime: t.start_time ?? '09:00',
  endTime: t.end_time ?? '17:00',
  sortOrder: t.sort_order ?? 0,
  requiredStaff: t.required_staff ?? undefined,
})

const toDbNotificationSchedule = (s: NotificationSchedule) => ({
  id: s.id,
  name: s.name,
  message: s.message,
  recipient_mode: s.recipientMode,
  recipient_ids: s.recipientIds,
  day_of_month: s.dayOfMonth,
  hour: s.hour,
  minute: s.minute,
  enabled: s.enabled,
  last_sent_at: s.lastSentAt ?? null,
})

const fromDbNotificationSchedule = (s: any): NotificationSchedule => ({
  id: s.id,
  name: s.name ?? '',
  message: s.message ?? '',
  recipientMode: s.recipient_mode === 'selected' ? 'selected' : 'all',
  recipientIds: Array.isArray(s.recipient_ids) ? s.recipient_ids : [],
  dayOfMonth: s.day_of_month ?? 1,
  hour: s.hour ?? 9,
  minute: s.minute ?? 0,
  enabled: s.enabled ?? true,
  lastSentAt: s.last_sent_at ?? undefined,
})

// プロフィール（= アプリの User）。SaaS版では users テーブルの代わりに profiles を使う。
const toDbProfile = (u: User) => ({
  id: u.id,
  name: u.name,
  role: u.role,
  hourly_rate: u.hourlyRate,
  receipt_name: u.receiptName ?? null,
  postal_code: u.postalCode ?? null,
  address: u.address ?? null,
  phone: u.phone ?? null,
  email: u.email ?? null,
  stamp_text: u.stamp?.text ?? null,
  stamp_shape: u.stamp?.shape ?? null,
  stamp_orientation: u.stamp?.orientation ?? null,
  stamp_font: u.stamp?.font ?? null,
  shift_reminder_enabled: u.shiftReminderEnabled ?? true,
  shift_reminder_days_before: u.shiftReminderDaysBefore ?? 1,
})

const fromDbProfile = (r: any): User => ({
  id: r.id,
  name: r.name,
  password: "", // SaaS版は Supabase Auth が管理（未使用）
  role: r.role,
  hourlyRate: r.hourly_rate ?? 0,
  receiptName: r.receipt_name ?? undefined,
  postalCode: r.postal_code ?? undefined,
  address: r.address ?? undefined,
  phone: r.phone ?? undefined,
  email: r.email ?? undefined,
  stamp: r.stamp_text
    ? {
        text: r.stamp_text,
        shape: r.stamp_shape ?? "circle",
        orientation: r.stamp_orientation ?? "vertical",
        font: r.stamp_font ?? "mincho",
      }
    : undefined,
  shiftReminderEnabled: r.shift_reminder_enabled ?? true,
  shiftReminderDaysBefore: r.shift_reminder_days_before ?? 1,
})

// プロフィール更新（自分 or 同組織のメンバー）。upsertではなくupdateでRLSを通す。
export function syncProfiles(users: User[]): void {
  for (const u of users) {
    supabase.from("profiles").update(toDbProfile(u)).eq("id", u.id).then(
      ({ error }) => {
        if (error) console.error(`[sync] profiles(${u.name}) の保存に失敗しました:`, error.message)
      }
    );
  }
}

// ---- Sync helper: 行ごとに upsert（全削除はしない＝データ消失を防ぐ） ----
// すべての行に現在の org_id を自動付与（マルチテナント分離）。
async function upsertRows<T>(
  table: string,
  items: T[],
  toDb: (item: T) => Record<string, unknown>,
  onConflict: string,
): Promise<void> {
  if (items.length === 0) return
  const rows = items.map((i) => ({ ...toDb(i), org_id: CURRENT_ORG_ID }))
  const { error } = await supabase.from(table).upsert(rows, { onConflict })
  // 保存に失敗しても画面は動き続けてしまうので、原因が分かるよう必ず記録する
  // （列の追加漏れなどで保存できていないことに気づけなかった事例があるため）
  if (error) console.error(`[sync] ${table} の保存に失敗しました:`, error.message)
}

// 特定の行だけを削除（削除操作はこちらで明示的に行う）
export function deleteRemote(table: string, match: Record<string, unknown>): void {
  supabase.from(table).delete().match(match).then(({ error }) => {
    if (error) console.error(`[sync] ${table} の削除に失敗しました:`, error.message)
  })
}

// ---- Public sync functions (fire-and-forget from store.ts) ----

export function syncUsers(users: User[]): void {
  upsertRows('users', users, toDbUser, 'id').catch(() => {})
}

export function syncEvents(events: ScheduleEvent[]): void {
  upsertRows('schedule_events', events, toDbEvent, 'id').catch(() => {})
}

export function syncAvailability(avail: Availability[]): void {
  upsertRows('availability', avail, toDbAvail, 'user_id,date').catch(() => {})
}

export function syncRequests(requests: AppRequest[]): void {
  upsertRows('app_requests', requests, toDbRequest, 'id').catch(() => {})
}

export function syncPayConfirmations(list: PayConfirmation[]): void {
  upsertRows('pay_confirmations', list, toDbPayConf, 'id').catch(() => {})
}

export function syncRecipients(recipients: Recipient[]): void {
  upsertRows('recipients', recipients, toDbRecipient, 'id').catch(() => {})
}

export function syncTemplates(templates: CommentTemplate[]): void {
  upsertRows('comment_templates', templates, toDbTemplate, 'id').catch(() => {})
}

export function syncEventApprovals(list: EventApproval[]): void {
  upsertRows('event_approvals', list, toDbEventApproval, 'id').catch(() => {})
}

export function syncTimeClocks(list: TimeClock[]): void {
  upsertRows('time_clocks', list, toDbTimeClock, 'id').catch(() => {})
}

export function syncChecklistItems(list: ChecklistItem[]): void {
  upsertRows('shift_checklist_items', list, toDbChecklistItem, 'id').catch(() => {})
}

export function syncHandoverNotes(list: HandoverNote[]): void {
  upsertRows('handover_notes', list, toDbHandoverNote, 'id').catch(() => {})
}

export function syncAttendanceAlerts(list: AttendanceAlert[]): void {
  upsertRows('attendance_alerts', list, toDbAttendanceAlert, 'id').catch(() => {})
}

export function syncReservations(list: Reservation[]): void {
  upsertRows('reservations', list, toDbReservation, 'id').catch(() => {})
}

export function syncReservationPlans(list: ReservationPlan[]): void {
  upsertRows('reservation_plans', list, toDbReservationPlan, 'id').catch(() => {})
}

export function syncCafeHours(list: CafeHours[]): void {
  upsertRows('cafe_hours', list, toDbCafeHours, 'id').catch(() => {})
}

export function syncCafeOrders(list: CafeOrder[]): void {
  upsertRows('cafe_orders', list, toDbCafeOrder, 'id').catch(() => {})
}

export function syncCafeProducts(list: CafeProduct[]): void {
  upsertRows('cafe_products', list, toDbCafeProduct, 'id').catch(() => {})
}

export function syncShiftTemplates(list: ShiftTemplate[]): void {
  upsertRows('shift_templates', list, toDbShiftTemplate, 'id').catch(() => {})
}

export function syncCafeMenuItems(list: CafeMenuItem[]): void {
  upsertRows('cafe_menu_items', list, toDbCafeMenuItem, 'id').catch(() => {})
}

export function syncCafeExpenseItems(list: CafeExpenseItem[]): void {
  upsertRows('cafe_expense_items', list, toDbCafeExpenseItem, 'id').catch(() => {})
}

export function syncCafeReports(list: CafeReport[]): void {
  upsertRows('cafe_reports', list, toDbCafeReport, 'id').catch(() => {})
}

export function syncNotificationSchedules(list: NotificationSchedule[]): void {
  upsertRows('notification_schedules', list, toDbNotificationSchedule, 'id').catch(() => {})
}

// ---- SaaS版：ログイン中の組織のデータを読み込む（RLSで自組織のみ） ----
export async function loadOrgData(): Promise<void> {
  const [
    profiles, events, avail, requests, pay, recipients,
    templates, approvals, reservations,
    timeClocks, checklistItems, handoverNotes, attendanceAlerts,
    cafeHours, shiftTemplates, notificationSchedules, cafeOrders, cafeProducts,
    reservationPlans, cafeReports, cafeMenuItems, cafeExpenseItems, cafeSales,
  ] = await Promise.all([
    supabase.from('profiles').select('*'),
    supabase.from('schedule_events').select('*'),
    supabase.from('availability').select('*'),
    supabase.from('app_requests').select('*'),
    supabase.from('pay_confirmations').select('*'),
    supabase.from('recipients').select('*'),
    supabase.from('comment_templates').select('*'),
    supabase.from('event_approvals').select('*'),
    supabase.from('reservations').select('*'),
    supabase.from('time_clocks').select('*'),
    supabase.from('shift_checklist_items').select('*'),
    supabase.from('handover_notes').select('*'),
    supabase.from('attendance_alerts').select('*'),
    supabase.from('cafe_hours').select('*'),
    supabase.from('shift_templates').select('*'),
    supabase.from('notification_schedules').select('*'),
    supabase.from('cafe_orders').select('*'),
    supabase.from('cafe_products').select('*'),
    supabase.from('reservation_plans').select('*'),
    supabase.from('cafe_reports').select('*'),
    supabase.from('cafe_menu_items').select('*'),
    supabase.from('cafe_expense_items').select('*'),
    fetchRecentCafeSales(),
  ])
  // 読み込みに失敗したテーブルは上書きせず前回の内容を残し、原因を記録する。
  // （黙って空にすると、画面上はデータが消えたようにしか見えないため）
  const put = (
    key: string,
    res: { data: any[] | null; error: { message: string } | null },
    map: (r: any) => unknown
  ) => {
    if (res.error) {
      console.error(`[sync] ${key} の読み込みに失敗しました:`, res.error.message)
      return
    }
    if (res.data) localStorage.setItem(key, JSON.stringify(res.data.map(map)))
  }
  put('sns_users', profiles, fromDbProfile)
  put('sns_events', events, fromDbEvent)
  put('sns_availability', avail, fromDbAvail)
  put('sns_requests', requests, fromDbRequest)
  put('sns_pay_confirmations', pay, fromDbPayConf)
  put('sns_recipients', recipients, fromDbRecipient)
  put('sns_comment_templates', templates, fromDbTemplate)
  put('sns_event_approvals', approvals, fromDbEventApproval)
  put('sns_reservations', reservations, fromDbReservation)
  put('sns_time_clocks', timeClocks, fromDbTimeClock)
  put('sns_checklist_items', checklistItems, fromDbChecklistItem)
  put('sns_handover_notes', handoverNotes, fromDbHandoverNote)
  put('sns_attendance_alerts', attendanceAlerts, fromDbAttendanceAlert)
  put('sns_cafe_hours', cafeHours, fromDbCafeHours)
  put('sns_shift_templates', shiftTemplates, fromDbShiftTemplate)
  put('sns_notification_schedules', notificationSchedules, fromDbNotificationSchedule)
  put('sns_cafe_orders', cafeOrders, fromDbCafeOrder)
  put('sns_cafe_products', cafeProducts, fromDbCafeProduct)
  put('sns_reservation_plans', reservationPlans, fromDbReservationPlan)
  put('sns_cafe_reports', cafeReports, fromDbCafeReport)
  put('sns_cafe_menu_items', cafeMenuItems, fromDbCafeMenuItem)
  put('sns_cafe_expense_items', cafeExpenseItems, fromDbCafeExpenseItem)
  put('sns_cafe_sales', cafeSales, fromDbCafeSale)
}

// 予約だけを読み込み直す。予約メール連携でサーバー側に新しい予約が入ったとき、
// 開きっぱなしの画面にも反映するために使う（読み込みに失敗したときは今の内容を残す）。
export async function reloadReservations(): Promise<boolean> {
  const res = await supabase.from('reservations').select('*')
  if (res.error || !res.data) return false
  localStorage.setItem('sns_reservations', JSON.stringify(res.data.map(fromDbReservation)))
  return true
}

// ---- Hydration: Supabase → localStorage on app start（旧・単一テナント用。SaaS版では未使用） ----

const SCHEMA_VERSION = '5'
const SCHEMA_KEY = 'sns_schema_version'

// Supabase を唯一の正とし、起動時に localStorage を上書きする。
// 戻り値: ok=接続できたか, userCount=Supabase上のユーザー数
export async function hydrateFromSupabase(): Promise<{ ok: boolean; userCount: number }> {
  try {
    const [users, events, avail, requests, payConf, recipients, templates] =
      await Promise.all([
        supabase.from('users').select('*'),
        supabase.from('schedule_events').select('*'),
        supabase.from('availability').select('*'),
        supabase.from('app_requests').select('*'),
        supabase.from('pay_confirmations').select('*'),
        supabase.from('recipients').select('*'),
        supabase.from('comment_templates').select('*'),
      ])

    if (users.error) throw users.error

    if (users.data) localStorage.setItem('sns_users', JSON.stringify(users.data.map(fromDbUser)))
    if (events.data) localStorage.setItem('sns_events', JSON.stringify(events.data.map(fromDbEvent)))
    if (avail.data) localStorage.setItem('sns_availability', JSON.stringify(avail.data.map(fromDbAvail)))
    if (requests.data) localStorage.setItem('sns_requests', JSON.stringify(requests.data.map(fromDbRequest)))
    if (payConf.data) localStorage.setItem('sns_pay_confirmations', JSON.stringify(payConf.data.map(fromDbPayConf)))
    if (recipients.data) localStorage.setItem('sns_recipients', JSON.stringify(recipients.data.map(fromDbRecipient)))
    if (templates.data) localStorage.setItem('sns_comment_templates', JSON.stringify(templates.data.map(fromDbTemplate)))

    localStorage.setItem(SCHEMA_KEY, SCHEMA_VERSION)

    // 後から追加したテーブルは未作成でも全体を壊さないよう個別に取得。
    try {
      const approvals = await supabase.from('event_approvals').select('*')
      if (!approvals.error && approvals.data) {
        localStorage.setItem(
          'sns_event_approvals',
          JSON.stringify(approvals.data.map(fromDbEventApproval))
        )
      }
    } catch {
      /* テーブル未作成などは無視 */
    }
    return { ok: true, userCount: users.data?.length ?? 0 }
  } catch {
    return { ok: false, userCount: 0 }
  }
}
