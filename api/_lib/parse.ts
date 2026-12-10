// ねっぱん！の予約通知メール（新規予約・キャンセル）を読み取る。
// 正規表現だけの決まった解析で、生成AIは使わない。外部通信もしない（純粋な関数のみ）。
// 未確認の書式は推測せず、kind="unknown" や issues に理由を入れて「要確認」に回す。

export const NEPPAN_SENDER = "auto-mail-sender@neppan.net";

export type MailKind = "new" | "cancel" | "change" | "unknown";

export interface ParsedMail {
  kind: MailKind;
  bookingNo: string | null; // 大文字小文字そのまま
  site: string | null; // 予約サイト（メール上の表記を正規化したもの）
  guestName: string;
  guestKana: string;
  checkinDate: string | null; // YYYY-MM-DD
  checkinTime: string | null; // HH:MM（なければ null）
  checkoutDate: string | null;
  roomTypeRaw: string;
  planRaw: string;
  roomCount: number | null;
  totalAmount: number | null;
  adults: number | null;
  children: number | null;
  note: string; // メール上の備考
  paymentRaw: string; // メール上の決済方法（空欄なら ""）
  sentAt: string | null; // 本文の送信日時（ISO・日本時間）
  /** 読み取りで見つかった問題。1つでもあれば自動登録せず要確認にする */
  issues: string[];
}

/** 全角英数・記号・空白を半角にそろえる（氏名・備考の読みやすさは保たれる） */
export function norm(s: string): string {
  return s.normalize("NFKC").replace(/\r\n?/g, "\n");
}

const LABELS = [
  "予約サイト",
  "予約番号",
  "宿泊者氏名",
  "チェックイン",
  "チェックアウト",
  "部屋タイプ",
  "プラン",
  "室数",
  "合計金額",
  "大人",
  "子供",
  "備考",
  "決済方法",
] as const;
type Label = (typeof LABELS)[number];

const WEEKDAYS = "日月火水木金土";

function pad(n: number | string, w = 2): string {
  return String(n).padStart(w, "0");
}

/** 日付が実在し、括弧内の曜日が合っているか確認して YYYY-MM-DD を返す。合わなければ null */
function toIsoDate(y: string, m: string, d: string, weekday?: string): string | null {
  const dt = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (
    dt.getUTCFullYear() !== Number(y) ||
    dt.getUTCMonth() !== Number(m) - 1 ||
    dt.getUTCDate() !== Number(d)
  )
    return null;
  if (weekday && WEEKDAYS[dt.getUTCDay()] !== weekday) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

const DATE_RE = /(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日(?:\s*\(([日月火水木金土])\))?/;

function parseDateTime(s: string): { date: string | null; time: string | null; bad: boolean } {
  const m = s.match(DATE_RE);
  if (!m) return { date: null, time: null, bad: false };
  const date = toIsoDate(m[1], m[2], m[3], m[4]);
  const rest = s.slice((m.index ?? 0) + m[0].length);
  const t = rest.match(/(\d{1,2})時\s*(?:(\d{1,2})分)?/);
  let time: string | null = null;
  if (t) {
    const h = Number(t[1]);
    const mi = Number(t[2] ?? 0);
    if (h <= 24 && mi < 60) time = `${pad(h)}:${pad(mi)}`;
  }
  return { date, time, bad: date === null };
}

/** 差出人 "名前 <addr>" からアドレスだけを取り出す */
export function senderAddress(from: string): string {
  const m = from.match(/<([^>]+)>/);
  return (m ? m[1] : from).trim().toLowerCase();
}

/** 予約サイト名の正規化（全角半角をそろえ、空白をつめる） */
export function normSite(s: string): string {
  return norm(s).replace(/\s+/g, "").trim();
}

function toNumber(s: string): number | null {
  const m = s.replace(/,/g, "").match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

/** JSTの "2026年12月10日 14時29分53秒" → ISO文字列（+09:00） */
function jstToIso(s: string): string | null {
  const m = s.match(/(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日\s*(\d{1,2})時\s*(\d{1,2})分(?:\s*(\d{1,2})秒)?/);
  if (!m) return null;
  const date = toIsoDate(m[1], m[2], m[3]);
  if (!date) return null;
  return `${date}T${pad(m[4])}:${pad(m[5])}:${pad(m[6] ?? 0)}+09:00`;
}

export interface MailInput {
  from: string;
  subject: string;
  body: string;
}

/** 件名・本文を解析する。ねっぱん！の通知でなければ null */
export function parseMail(input: MailInput): ParsedMail | null {
  const subject = norm(input.subject).trim();
  const body = norm(input.body);

  // ねっぱん！の通知かどうか（件名の先頭タグ）。違えば無視する
  if (!/^\[ねっぱん!?\]/.test(subject)) return null;

  const issues: string[] = [];

  // ---- 件名 ----
  // 例: [ねっぱん!]○予約のお知らせ「楽天トラベル」【予約.RYa0nuddsk】2027年01月20日(水)16時00分[大人1名1部屋:1泊]テスト テスト
  const subj = subject.match(/^\[ねっぱん!?\]\s*[○◯]?\s*([^「]*?)のお知らせ\s*「(.*?)」\s*【([^.】]+)\.([^】]+)】/);
  let subjKind: string | null = null;
  let subjSite: string | null = null;
  let subjNo: string | null = null;
  if (subj) {
    subjKind = subj[1].replace(/\s/g, "");
    subjSite = normSite(subj[2]);
    subjNo = subj[4].trim();
  }

  // ---- 本文 ----
  const lines = body.split("\n");

  // 先頭付近の「予約のお知らせ(送信日時:...)」
  let headKind: string | null = null;
  let sentAt: string | null = null;
  for (const line of lines.slice(0, 15)) {
    const h = line.match(/^\s*(\S+?)のお知らせ\s*\((?:送信日時)\s*[:]\s*(.+?)\)\s*$/);
    if (h) {
      headKind = h[1];
      sentAt = jstToIso(h[2]);
      break;
    }
  }

  // 宛先の施設名（別の施設宛てを誤って取り込まない）
  const forFacility = /宿\s*ぽっぽや\s*御中/.test(body);
  if (!forFacility) issues.push("宛先が「宿 ぽっぽや 御中」ではありません");

  // ラベル付きの行を読む。備考だけは複数行にまたがることがある
  const fields: Partial<Record<Label, string>> = {};
  let cur: Label | null = null;
  for (const raw of lines) {
    const m = raw.match(/^\s*([^:\s][^:]*?)\s*:\s?(.*)$/);
    const label = m ? (m[1].replace(/\s+/g, "") as Label) : null;
    if (m && label && (LABELS as readonly string[]).includes(label)) {
      if (fields[label] === undefined) {
        fields[label] = m[2].trim();
        cur = label;
      } else {
        cur = null; // 同じ項目が2回目に出たら無視（最初のものを採用）
      }
      continue;
    }
    if (cur === "備考") {
      if (/^\s*(※|[-=━─＝]{3,})/.test(raw)) {
        cur = null;
      } else {
        fields["備考"] = `${fields["備考"]}\n${raw.trim()}`;
      }
    } else {
      cur = null;
    }
  }
  const note = (fields["備考"] ?? "").replace(/\n+$/g, "").trim();

  // 氏名とフリガナ: "テスト テスト(テスト テスト)"
  let guestName = (fields["宿泊者氏名"] ?? "").trim();
  let guestKana = "";
  const nm = guestName.match(/^(.*?)\s*\((.*)\)\s*$/);
  if (nm) {
    guestName = nm[1].trim();
    guestKana = nm[2].trim();
  }

  const siteRaw = fields["予約サイト"] ?? "";
  const site = siteRaw ? normSite(siteRaw) : null;
  const bookingNo = (fields["予約番号"] ?? "").trim() || null;

  const ci = parseDateTime(fields["チェックイン"] ?? "");
  const co = parseDateTime(fields["チェックアウト"] ?? "");
  if (!fields["チェックイン"] || ci.date === null) issues.push("チェックイン日を読み取れません");
  if (!fields["チェックアウト"] || co.date === null) issues.push("チェックアウト日を読み取れません");
  if (ci.date && co.date && co.date <= ci.date) issues.push("チェックアウト日がチェックイン日以前です");

  const adults = fields["大人"] !== undefined ? toNumber(fields["大人"]) : null;
  const children = fields["子供"] !== undefined ? toNumber(fields["子供"]) : null;
  if (adults === null) issues.push("大人の人数を読み取れません");
  if (children === null) issues.push("子供の人数を読み取れません");

  const roomCount = fields["室数"] !== undefined ? toNumber(fields["室数"]) : null;
  const totalAmount = fields["合計金額"] !== undefined ? toNumber(fields["合計金額"]) : null;

  if (!site) issues.push("予約サイトを読み取れません");
  if (!bookingNo) issues.push("予約番号を読み取れません");

  // ---- 種別（件名と本文の両方から判定し、食い違えば要確認）----
  const kindOf = (k: string | null): MailKind | null => {
    if (!k) return null;
    if (k === "予約") return "new";
    if (k === "キャンセル") return "cancel";
    if (k.includes("変更")) return "change";
    return "unknown";
  };
  const k1 = kindOf(subjKind);
  const k2 = kindOf(headKind);
  let kind: MailKind = k1 ?? k2 ?? "unknown";
  if (k1 && k2 && k1 !== k2) {
    kind = "unknown";
    issues.push("件名と本文の通知種別が一致しません");
  }
  if (!subj) issues.push("件名の書式を読み取れません");

  // ---- 件名と本文の突き合わせ ----
  if (subjNo && bookingNo && subjNo !== bookingNo) issues.push("件名と本文の予約番号が一致しません");
  if (subjSite && site && subjSite !== site) issues.push("件名と本文の予約サイトが一致しません");
  const sm = subject.match(/\[大人(\d+)名(\d+)部屋:(\d+)泊\]/);
  if (sm) {
    if (adults !== null && Number(sm[1]) !== adults) issues.push("件名と本文の大人の人数が一致しません");
    if (roomCount !== null && Number(sm[2]) !== roomCount) issues.push("件名と本文の室数が一致しません");
    if (ci.date && co.date) {
      const nights = Math.round((Date.parse(co.date) - Date.parse(ci.date)) / 86400000);
      if (nights !== Number(sm[3])) issues.push("件名と本文の泊数が一致しません");
    }
  }

  return {
    kind,
    bookingNo,
    site,
    guestName,
    guestKana,
    checkinDate: ci.date,
    checkinTime: ci.time,
    checkoutDate: co.date,
    roomTypeRaw: (fields["部屋タイプ"] ?? "").trim(),
    planRaw: (fields["プラン"] ?? "").trim(),
    roomCount,
    totalAmount,
    adults,
    children,
    note,
    paymentRaw: (fields["決済方法"] ?? "").trim(),
    sentAt,
    issues,
  };
}
