// アプリ全体で使うデータ型の定義（プロトタイプ）

// cafe_manager はメンバーとほぼ同じ権限だが、LOCOMO CAFEの営業時間を追加・編集できる
export type Role = "owner" | "member" | "cafe_manager";

export const ROLE_LABEL: Record<Role, string> = {
  owner: "管理者",
  member: "メンバー",
  cafe_manager: "カフェ管理人",
};

// デジタル印影（領収書に使用）
export type StampShape = "circle" | "square";
export type StampOrientation = "vertical" | "horizontal";
export type StampFont = "mincho" | "gothic" | "maru" | "kaisho";
export interface StampConfig {
  text: string;
  shape: StampShape;
  orientation: StampOrientation;
  font: StampFont;
}

export interface User {
  id: string;
  name: string;
  password: string; // 4桁の数字。※プロトタイプ用。本番ではサーバ側でハッシュ化します
  role: Role;
  hourlyRate: number; // 時給（円）。オーナーが設定
  // プロフィール（任意・領収書に反映）
  receiptName?: string; // 領収書の発行者名（未設定なら表示名を使用）
  postalCode?: string;
  address?: string;
  phone?: string;
  email?: string;
  stamp?: StampConfig;
  // シフト前日通知（メンバー本人が設定。未設定は有効・1日前扱い）
  shiftReminderEnabled?: boolean;
  shiftReminderDaysBefore?: number;
}

// シフト前通知の「何日前」の選択肢（0=当日、7日前まで）
export const SHIFT_REMINDER_DAYS_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7];
export const DEFAULT_SHIFT_REMINDER_ENABLED = true;
export const DEFAULT_SHIFT_REMINDER_DAYS_BEFORE = 1;

// 予定（いつ・どこで・誰が・何を）
// 業務場所ごとに色分けするため、種別は場所名で持つ
export type EventType = "train" | "retro" | "locomo";

export interface ScheduleEvent {
  id: string;
  date: string; // "YYYY-MM-DD"
  type: EventType; // train=トレインルーム / retro=レトロルーム
  title: string; // 何をするか
  location: string; // どこで
  assigneeIds: string[]; // 誰が（複数可）
  start: string; // "HH:MM"
  end: string; // "HH:MM"
  note: string;
}

// オーナーからメンバーへの依頼（申請）。メンバーが承認すると予定になる
export type RequestStatus = "pending" | "approved" | "rejected";

export interface AppRequest {
  id: string;
  date: string; // "YYYY-MM-DD"
  fromUserId: string; // 申請したオーナー
  toUserId: string; // 依頼されたメンバー
  type: EventType;
  title: string;
  location: string;
  start: string; // "HH:MM"
  end: string; // "HH:MM"
  note: string;
  status: RequestStatus;
  eventId?: string; // 元になった予定（あれば。承認時の重複作成を防ぐ）
}

export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = {
  pending: "承認待ち",
  approved: "承認済み",
  rejected: "却下",
};

// 領収書の宛名（宛名帳）。個人=様 / 法人=御中
export type RecipientType = "individual" | "corporate";

export interface Recipient {
  id: string;
  userId: string; // 登録したメンバー
  name: string;
  type: RecipientType;
}

export const HONORIFIC: Record<RecipientType, string> = {
  individual: "様",
  corporate: "御中",
};

export const RECIPIENT_TYPE_LABEL: Record<RecipientType, string> = {
  individual: "個人",
  corporate: "法人",
};

// 報酬の確定・承認（オーナーが稼働時間と金額を確定して承認 → メンバーの報酬に反映）
export type PayConfirmStatus = "requested" | "confirmed" | "approved";

export interface PayConfirmation {
  id: string;
  userId: string; // 対象メンバー
  quarter: string; // 対象四半期 "2026-Q2"
  hours: number; // 確定稼働時間（管理者が調整可能）
  workAmount: number; // 稼働報酬
  videoAmount: number; // 動画編集報酬
  amount: number; // 合計確定額（workAmount + videoAmount）
  note?: string; // 管理者メモ（任意）
  status: PayConfirmStatus; // approved=承認済み（メンバーに反映）
  requestedAt: string; // "YYYY-MM-DD"
  confirmedAt?: string;
  approvedAt?: string; // 承認日
}

// 予定ごとの報酬承認（予定が過ぎる→管理者が承認依頼→メンバーが承認→報酬確定）
export type EventApprovalStatus = "requested" | "approved" | "rejected";

export interface ExtraItem {
  name: string;
  amount: number;
}

export interface EventApproval {
  id: string;
  eventId: string; // 対象の予定
  userId: string; // 対象メンバー
  hours: number; // 稼働時間
  amount: number; // 合計額（稼働報酬＋交通費＋その他）
  note?: string;
  // 内訳（別々に計上）
  workAmount?: number; // 稼働報酬
  expense?: number; // 交通費
  extraItems?: ExtraItem[]; // その他の品目
  status: EventApprovalStatus; // requested=承認依頼中 / approved=メンバー承認済み
  requestedAt: string; // 管理者が依頼した日
  approvedAt?: string; // メンバーが承認した日
}

export const EVENT_APPROVAL_STATUS_LABEL: Record<EventApprovalStatus, string> = {
  requested: "承認待ち",
  approved: "承認済み",
  rejected: "却下",
};

// メンバーの空き状況。対応できる業務（シフトのコマ）を複数選択 + コメント。
// slots には ShiftTemplate.id を保存する。
export interface Availability {
  userId: string;
  date: string; // "YYYY-MM-DD"
  slots: string[];
  comment: string;
}

// コメントの定型文（ユーザーごとに作成・使い回し）
export interface CommentTemplate {
  id: string;
  userId: string;
  text: string;
}

export const EVENT_TYPE_LABEL: Record<string, string> = {
  train: "トレインルーム",
  retro: "レトロルーム",
  locomo: "LOCOMO CAFE",
  // 以下は旧データ互換（過去に登録済みの予定が壊れないように残す）
  shift: "出勤",
  shooting: "撮影",
  meeting: "会議",
  delivery: "納品",
  other: "その他",
  work: "稼働",
};

export const EVENT_TYPE_COLOR: Record<string, string> = {
  train: "#3b82f6", // 青
  retro: "#f59e0b", // オレンジ
  locomo: "#12b886", // 緑
  // 以下は旧データ互換
  shift: "#12b886",
  shooting: "#f59e0b",
  meeting: "#8b5cf6",
  delivery: "#ef4444",
  other: "#64748b",
  work: "#3b82f6",
};

// 凡例・選択肢に表示する順序
export const EVENT_TYPES: EventType[] = ["train", "retro", "locomo"];

// 宿泊予約（ねっぱん！のiCalフィードから同期。アプリ側では編集不可・読み取り専用）
export type ReservationStatus = "confirmed" | "cancelled";

export interface Reservation {
  id: string;
  neppanBookingId: string;
  source: string; // manual（手入力）/ neppan / rakuten / jalan / booking / airbnb / ikyu / other
  checkinDate: string; // "YYYY-MM-DD"
  checkoutDate: string; // "YYYY-MM-DD"
  checkinTime: string; // "HH:MM"
  roomType: string;
  guestName: string;
  address: string;
  adults: number; // 大人
  children: number; // 就学児
  infants: number; // 幼児
  pastStayCount: number; // 過去の宿泊回数（0=今回が初めて）
  note: string;
  status: ReservationStatus;
  paymentMethod?: PaymentMethod; // 決済方法（未設定＝過去に登録された予約）
  paymentAmount?: number; // 現地決済の金額（円）。事前決済のときは0
  planId?: string; // 予約プラン（ReservationPlan.id）
  // ---- 予約メール連携（ねっぱん！）で自動登録された予約の情報。手入力の予約では未設定 ----
  mailManaged?: boolean; // メール連携で作られた予約か
  extSite?: string; // 予約サイト（メール上の表記）
  extBookingNo?: string; // 外部予約番号
  guestKana?: string; // フリガナ
  planName?: string; // プラン名の原文
  totalAmount?: number; // メール記載の合計金額（現地支払額ではない）
  mailNote?: string; // メール由来の備考（スタッフのメモ note とは別）
  childrenTotal?: number; // 子供の合計（就学児・幼児の内訳が未確認のとき）
  unconfirmed?: string[]; // 未確認の項目（UNCONFIRMED_LABEL のキー）
  needsReview?: boolean; // 要確認
  reviewReason?: string;
  mailSentAt?: string; // 最後に反映したメールの送信日時
}

// メール連携で「未確認」になっている項目の表示名
export const UNCONFIRMED_LABEL: Record<string, string> = {
  pastStayCount: "過去の宿泊回数",
  address: "住所",
  paymentMethod: "決済方法",
  paymentAmount: "現地支払額",
  childrenBreakdown: "子供の内訳（就学児・幼児）",
  plan: "プラン",
  checkinTime: "チェックイン時間",
};

// 予約の決済方法
export type PaymentMethod = "onsite" | "prepaid";

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  onsite: "現地決済",
  prepaid: "事前決済",
};

// 予約プラン（オーナーが設定画面で追加・削除する。名前のみ）
export interface ReservationPlan {
  id: string;
  name: string;
  sortOrder: number;
}

// LOCOMO CAFEの営業時間（1日1件。営業する日だけ登録する）
export interface CafeHours {
  id: string;
  date: string; // "YYYY-MM-DD"
  openTime: string; // "HH:MM"
  closeTime: string; // "HH:MM"
  note: string;
}

export const DEFAULT_CAFE_OPEN_TIME = "09:00";
export const DEFAULT_CAFE_CLOSE_TIME = "17:00";

// LOCOMO CAFEの発注（カフェ管理人がオーナーへ送る仕入れ依頼）
export type CafeOrderStatus = "pending" | "done";

export const CAFE_ORDER_STATUS_LABEL: Record<CafeOrderStatus, string> = {
  pending: "未対応",
  done: "対応済み",
};

export interface CafeOrder {
  id: string;
  userId: string; // 発注したカフェ管理人
  items: string; // 発注内容（登録商品×数量を組み立てた文字列）
  note: string; // 補足メモ（任意）
  status: CafeOrderStatus;
  createdAt: string; // ISO日時
  doneAt?: string; // ISO日時
  cafeDate?: string; // 対象のLOCOMO CAFE営業日 "YYYY-MM-DD"
  deadline?: string; // 発注締切日（cafeDateから各商品の発注リードタイムで計算） "YYYY-MM-DD"
  cancelRequested?: boolean; // カフェ管理人が取り消しを依頼した（オーナーの承認待ち）
  totalAmount?: number; // 発注時点の概算合計（円）。商品の単価×数量の合計（単価未設定の商品は含まない）
}

// 発注できる商品の数量単位
export type CafeProductUnit = "g" | "個";

export const CAFE_PRODUCT_UNIT_LABEL: Record<CafeProductUnit, string> = {
  g: "g",
  個: "個",
};
export const CAFE_PRODUCT_UNITS: CafeProductUnit[] = ["g", "個"];

// 発注できる商品のマスタ（オーナー・カフェ管理人があらかじめ登録しておく）
export interface CafeProduct {
  id: string;
  name: string; // 商品名（例: コーヒー豆）
  supplier: string; // 発注先
  unit: CafeProductUnit; // 発注時の数量単位（g / 個）
  leadDays: number; // 何日前までに発注が必要か
  sortOrder: number;
  unitPrice?: number; // 単価。priceQty ぶんの金額（円）。未設定なら金額は計算しない
  priceQty?: number; // 単価の基準数量。例: 100g 800円 なら 100（未設定=1）
}

// 販売商品のカテゴリー（未設定の商品は「未分類」として表示する）
export type CafeMenuCategory = "drink" | "food" | "set";
export const CAFE_MENU_CATEGORIES: CafeMenuCategory[] = ["drink", "food", "set"];
export const CAFE_MENU_CATEGORY_LABEL: Record<CafeMenuCategory, string> = {
  drink: "ドリンク",
  food: "フード",
  set: "セットメニュー",
};

// LOCOMO CAFEで販売している商品（メニュー）。日報で「売れた商品」を入力するときの選択肢になる。
// 仕入れ用の CafeProduct（発注商品）とは別のもの。
export interface CafeMenuItem {
  id: string;
  name: string; // 商品名（例: カフェラテ）
  price: number; // 販売価格（円）
  sortOrder: number;
  category?: CafeMenuCategory;
  chooseTemp?: boolean; // レジで会計するときに HOT / ICE を選ぶ
  components?: { menuId: string; qty: number }[]; // セットメニューの中身（単品の商品と数）
  variants?: string[]; // 会計のときに選ぶ種類（例: リンゴ・オレンジ）。値段は同じ
}

// 日報に記録する、売れた商品1行分。商品名・価格はその日の時点のものを保存する
// （あとで価格を変えたり商品を削除しても、過去の売上が変わらないように）。
export interface CafeReportItem {
  menuId: string;
  name: string;
  price: number;
  qty: number;
  parts?: CafeSetPart[]; // セットメニューの中身（売れた時点のもの）。単品の数に数える
}

// セット1つに含まれる単品
export interface CafeSetPart {
  menuId: string;
  name: string; // HOT / ICE を選んだ場合は「コーヒー（HOT）」
  qty: number;
}

// 日報に記録する仕入れ・経費1行分。項目名はその日の時点のものを保存する
// （あとで項目名を変えたり削除しても、過去の日報の表示が変わらないように）。
export interface CafeReportExpense {
  id: string;
  categoryId?: string; // 登録した経費項目（なければ自由入力）
  name: string;
  amount: number; // 金額（円）
  orderId?: string; // 発注から取り込んだ場合の発注ID（二重取り込みを防ぐ）
  // 発注商品の仕入れとして数量を入れた場合。単価は保存時点の値を残す
  // （あとで商品の単価を変えても、過去の経費が変わらないように）。
  productId?: string; // 発注商品（CafeProduct.id）
  qty?: number; // 数量
  unit?: string; // 単位（g / 個）
  unitPrice?: number; // 単価（priceQty ぶんの金額・円）。未設定の商品は金額を直接入力
  priceQty?: number; // 単価の基準数量
}

// 経費の項目（仕入れ・ガス代など）。日報で選ぶ候補になる。
export interface CafeExpenseItem {
  id: string;
  name: string;
  sortOrder: number;
}

// カフェのレジ：支払方法（記録するだけで、決済そのものは行わない）
export type CafePayment = "cash" | "qr" | "card" | "other";
export const CAFE_PAYMENTS: CafePayment[] = ["cash", "qr", "card", "other"];
export const CAFE_PAYMENT_LABEL: Record<CafePayment, string> = {
  cash: "現金",
  qr: "QR決済",
  card: "カード",
  other: "その他",
};

// レジの会計1件。操作できるのはカフェ管理人だけ。取り消しは削除せず voidedAt を付ける。
export interface CafeSale {
  id: string;
  date: string; // 会計した日 "YYYY-MM-DD"
  soldAt: string; // 会計日時（ISO）
  userId: string;
  items: CafeReportItem[]; // 商品名・価格は会計時点の値
  total: number; // 合計（税込・円）
  payment: CafePayment;
  received?: number; // 現金のときの預かり金額
  voidedAt?: string; // 取り消した日時
  // 注文票：作り終えたかどうかの管理
  orderNo?: number; // その日の注文番号（機能の追加前の会計にはない）
  prepared?: number[]; // 明細ごとの「作った」数（items と同じ並び）
  servedAt?: string; // お客様に渡した日時
}

// LOCOMO CAFEの日報（1日1件。オーナー・カフェ管理人だけが見られる）
export interface CafeReport {
  id: string;
  date: string; // 対象の営業日 "YYYY-MM-DD"
  userId: string; // 記入した（最後に更新した）人
  items: CafeReportItem[]; // 売れた商品
  sales: number; // その日の売上（円）= items の 価格×数量 の合計
  expenses?: CafeReportExpense[]; // 仕入れ・経費（以前の日報は未設定=0円）
  note: string; // 1日の様子
  // その日のカレンダー登録（LOCOMO CAFEの営業時間・メモ）を保存時に写しておく
  openTime?: string; // "HH:MM"
  closeTime?: string; // "HH:MM"
  hoursNote?: string; // 営業日のメモ
  // レジの記録がある日は、items と sales はレジの会計から自動で入る
  fromRegister?: boolean;
  manualItems?: CafeReportItem[]; // レジに置き換わる前の手入力（レジの会計をすべて取り消すと戻る）
  manualSales?: number;
  updatedAt: string; // ISO日時
}

// シフトのコマ（勤務パターン）。管理者が設定画面で追加・編集できる。
// timing = 宿泊のどのタイミングで発生する業務かを表す
export type ShiftTiming = "checkin" | "every_morning" | "middle_day" | "checkout";

export const SHIFT_TIMING_LABEL: Record<ShiftTiming, string> = {
  checkin: "チェックイン日",
  every_morning: "泊まった翌朝すべて",
  middle_day: "連泊の中日のみ",
  checkout: "チェックアウト日",
};

export const SHIFT_TIMINGS: ShiftTiming[] = [
  "checkin",
  "every_morning",
  "middle_day",
  "checkout",
];

export interface ShiftTemplate {
  id: string;
  name: string; // 業務名（例: 朝食対応）
  timings: ShiftTiming[]; // 複数選択可（例: チェックイン日 と 連泊の中日 の両方で発生する業務）
  startTime: string; // "HH:MM"
  endTime: string; // "HH:MM"
  sortOrder: number;
  requiredStaff?: number; // 必要人員（承認済みがこの人数に達したら、それ以上の承認・依頼はできない）。未設定=上限なし
}

// 初期設定として用意するコマ。設定画面から追加・編集・削除できる。
export const DEFAULT_SHIFT_TEMPLATES: Omit<ShiftTemplate, "id">[] = [
  { name: "チェックイン・夕食準備", timings: ["checkin"], startTime: "15:00", endTime: "19:00", sortOrder: 1 },
  { name: "朝食対応", timings: ["every_morning"], startTime: "07:00", endTime: "10:00", sortOrder: 2 },
  { name: "夕食準備", timings: ["middle_day"], startTime: "15:00", endTime: "19:00", sortOrder: 3 },
  { name: "清掃", timings: ["checkout"], startTime: "10:00", endTime: "13:00", sortOrder: 4 },
];

// 客室（宿ぽっぽやは2部屋）
// 宿泊できるのはこの2室のみ。1室につき1日1組までしか受けられない。
// （LOCOMO CAFE は宿泊ではなく業務場所なので、ここには含めない）
export const ROOM_TYPES = ["トレインルーム", "レトロルーム"] as const;

// 人数プルダウンの選択肢（0〜10人）
export const GUEST_COUNT_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

// 過去の宿泊回数プルダウンの選択肢（0=今回が初めて、10=10回以上）
export const STAY_COUNT_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

// チェックイン時刻の選択肢。受け入れが16:00〜22:00のため、それ以外の時間は選べない。
export const CHECKIN_TIME_OPTIONS: string[] = (() => {
  const list: string[] = [];
  for (let h = 16; h <= 21; h++) {
    list.push(`${String(h).padStart(2, "0")}:00`);
    list.push(`${String(h).padStart(2, "0")}:30`);
  }
  list.push("22:00");
  return list;
})();

export const DEFAULT_CHECKIN_TIME = "16:00";

// 予約サイトの表示名
export const RESERVATION_SOURCE_LABEL: Record<string, string> = {
  manual: "手入力",
  neppan: "ねっぱん",
  own_site: "自社サイト",
  rakuten: "楽天トラベル",
  jalan: "じゃらん",
  booking: "Booking.com",
  airbnb: "Airbnb",
  ikyu: "一休.com",
  expedia: "Expedia",
  other: "その他",
};

// 管理者が予約を手入力する際に選べる予約元（自動連携専用の neppan は含めない）
export const MANUAL_RESERVATION_SOURCES = [
  "own_site",
  "rakuten",
  "jalan",
  "ikyu",
  "airbnb",
  "booking",
  "expedia",
] as const;

// 出退勤打刻（1ユーザー・1日1レコード）
export interface TimeClock {
  id: string;
  userId: string;
  date: string; // "YYYY-MM-DD"
  clockIn?: string; // ISO日時
  clockOut?: string; // ISO日時
}

// シフト(予定)ごとの業務チェックリスト
export interface ChecklistItem {
  id: string;
  eventId: string;
  text: string;
  done: boolean;
}

// 申し送り・引き継ぎメモ（日付単位・全員が閲覧/追加可能）
export interface HandoverNote {
  id: string;
  date: string; // "YYYY-MM-DD"
  userId: string; // 書いた人
  text: string;
  createdAt: string; // ISO日時
}

// 遅刻・欠勤の連絡
export type AttendanceAlertKind = "late" | "absent";

export const ATTENDANCE_ALERT_LABEL: Record<AttendanceAlertKind, string> = {
  late: "遅刻",
  absent: "欠勤",
};

export interface AttendanceAlert {
  id: string;
  userId: string;
  date: string; // "YYYY-MM-DD"
  kind: AttendanceAlertKind;
  note: string;
  createdAt: string; // ISO日時
}

// 通知スケジュール（毎月◯日◯時に、指定したメンバーへプッシュ通知を送る設定）
// 管理者が設定画面で追加・編集する。送信先「すべて」は自分（オーナー）以外の全員を指す。
export type NotificationRecipientMode = "all" | "selected";

export const NOTIFICATION_RECIPIENT_MODE_LABEL: Record<NotificationRecipientMode, string> = {
  all: "すべて",
  selected: "個別に選択",
};

export interface NotificationSchedule {
  id: string;
  name: string; // 通知の種類の名前（例: 稼働可能日の入力リマインド）
  message: string;
  recipientMode: NotificationRecipientMode;
  recipientIds: string[]; // recipientMode === "selected" のときに使う
  dayOfMonth: number; // 1〜28
  hour: number; // 0〜23
  minute: number; // 0〜59
  enabled: boolean;
  lastSentAt?: string; // ISO日時。同じ月に二重送信しないための判定に使う
}

// 日にちは29〜31日を除く（存在しない月があるため）
export const NOTIFICATION_DAY_OPTIONS: number[] = Array.from({ length: 28 }, (_, i) => i + 1);
export const NOTIFICATION_HOUR_OPTIONS: number[] = Array.from({ length: 24 }, (_, i) => i);
export const NOTIFICATION_MINUTE_OPTIONS: number[] = [0, 15, 30, 45];

