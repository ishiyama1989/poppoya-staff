/* eslint-disable no-irregular-whitespace -- 全角スペースを含むメール見本を使うため */
// 予約メール連携のテスト（匿名化したメールのみ使用）
// 実行: npm run test:api
import assert from "node:assert/strict";
import { test } from "node:test";
import { ingestMessage, type MailMessage } from "../_lib/ingest.js";
import { parseMail } from "../_lib/parse.js";
import { classifyPlan, mapPayment, mapRoom, mapSource } from "../_lib/decide.js";
import { FakeDb } from "./fakeDb.js";
import { notifyCancellation, planNotices, runDaily } from "../_lib/cancelNotice.js";

const FROM = "ねっぱん！ <auto-mail-sender@neppan.net>";

interface Opt {
  type?: "予約" | "キャンセル" | "変更";
  site?: string;
  no?: string;
  sent?: string; // 例: "2026年12月20日　10時00分00秒"
  checkin?: string;
  checkout?: string;
  room?: string;
  plan?: string;
  rooms?: string;
  adults?: number;
  children?: number;
  note?: string;
  pay?: string;
  nights?: number;
}

/** 本文のサンプルと同じ書式でメールを作る（氏名は匿名） */
function mail(o: Opt = {}): { subject: string; body: string } {
  const type = o.type ?? "予約";
  const site = o.site ?? "楽天トラベル";
  const no = o.no ?? "AbC123xyz";
  const adults = o.adults ?? 2;
  const children = o.children ?? 0;
  const nights = o.nights ?? 1;
  const checkin = o.checkin ?? "2027年03月10日（水）16時00分";
  const checkout = o.checkout ?? "2027年03月11日（木）";
  const subject = `[ねっぱん！]○${type}のお知らせ「${site}」【${type}.${no}】${checkin}[大人${adults}名${o.rooms ?? "1"}部屋：${nights}泊]テスト テスト`;
  const body = [
    `${type}のお知らせ(送信日時：${o.sent ?? "2026年12月20日　10時00分00秒"})`,
    "宿　ぽっぽや　御中",
    `予約サイト　　：${site}`,
    `予約番号　　　：${no}`,
    "宿泊者氏名　　：テスト テスト(テスト　テスト)",
    `チェックイン　：${checkin}`,
    `チェックアウト：${checkout}`,
    `部屋タイプ　　：${o.room ?? "TRAIN ROOM"}`,
    `プラン　　　　：${o.plan ?? "【ファミリー】◆素泊り◆電車で遊びつくして電車で寝れる！【６名様まで】"}`,
    `室数　　　　　：${o.rooms ?? "1"}室`,
    "合計金額　　　：33,000円",
    `大人　　　　　：${adults}名`,
    `子供　　　　　：${children}名`,
    `備考　　　　　：${o.note ?? ""}`,
    `決済方法　　　：${o.pay ?? ""}`,
  ].join("\n");
  return { subject, body };
}

let seq = 0;
function msg(o: Opt = {}, over: Partial<MailMessage> = {}): MailMessage {
  const { subject, body } = mail(o);
  return { id: `gm-${++seq}`, from: FROM, subject, body, receivedAt: "2026-12-20T01:00:00Z", ...over };
}

// ---------- 解析 ----------

test("仕様書のサンプル（楽天トラベル・新規）を正しく読み取る", () => {
  const { subject, body } = mail({
    no: "RYa0nuddsk",
    checkin: "2027年01月20日（水）16時00分",
    checkout: "2027年01月21日（木）",
    adults: 1,
    sent: "2026年12月10日　14時29分53秒",
  });
  const p = parseMail({ from: FROM, subject, body })!;
  assert.deepEqual(p.issues, []);
  assert.equal(p.kind, "new");
  assert.equal(p.site, "楽天トラベル");
  assert.equal(p.bookingNo, "RYa0nuddsk"); // 大文字小文字そのまま
  assert.equal(p.guestName, "テスト テスト");
  assert.equal(p.guestKana, "テスト テスト");
  assert.equal(p.checkinDate, "2027-01-20");
  assert.equal(p.checkinTime, "16:00");
  assert.equal(p.checkoutDate, "2027-01-21");
  assert.equal(p.adults, 1);
  assert.equal(p.children, 0);
  assert.equal(p.totalAmount, 33000);
  assert.equal(p.sentAt, "2026-12-10T14:29:53+09:00");
  assert.equal(p.paymentRaw, "");
});

test("全角・半角の混在、コロンの種類、改行コードの違いに対応する", () => {
  const { subject, body } = mail({ adults: 3 });
  const half = body.replace(/：/g, ":").replace(/　/g, " ").replace(/\n/g, "\r\n");
  const p = parseMail({ from: FROM, subject, body: half })!;
  assert.deepEqual(p.issues, []);
  assert.equal(p.adults, 3);
  assert.equal(p.bookingNo, "AbC123xyz");
});

test("ねっぱん！以外の件名は対象外（null）", () => {
  assert.equal(parseMail({ from: FROM, subject: "ご案内", body: "予約番号：X" }), null);
});

test("曜日が日付と合わない・件名と本文が食い違うものは問題として検出", () => {
  const bad = mail({ checkin: "2027年03月10日（月）16時00分" });
  assert.ok(parseMail({ from: FROM, ...bad })!.issues.length > 0);
  const m = mail({ no: "AAA" });
  const mismatch = parseMail({ from: FROM, subject: m.subject.replace("AAA", "BBB"), body: m.body })!;
  assert.ok(mismatch.issues.some((x) => x.includes("予約番号")));
});

test("備考は複数行も読み取れる", () => {
  const { subject, body } = mail({ note: "到着は遅めです\n子供用ベッド希望" });
  const p = parseMail({ from: FROM, subject, body: body.replace("備考　　　　　：到着は遅めです\n子供用ベッド希望", "備考　　　　　：到着は遅めです\n子供用ベッド希望") })!;
  assert.equal(p.note, "到着は遅めです\n子供用ベッド希望");
  assert.equal(p.paymentRaw, "");
});

// ---------- 変換ルール ----------

test("予約元の変換（楽天／じゃらん／自社サイト）", () => {
  assert.equal(mapSource("楽天トラベル", []), "rakuten");
  assert.equal(mapSource("じゃらんnet(通常予約(非会員))", []), "jalan");
  assert.equal(mapSource("じゃらんnet(自社予約・通常予約(非会員))", []), "own_site");
  assert.equal(mapSource("一休.com", []), null); // 未確認は推測しない
  assert.equal(mapSource("一休.com", [{ kind: "source", pattern: "一休", value: "ikyu" }]), "ikyu");
});

test("部屋の変換（トレインルームのみ確認済み。未知は null）", () => {
  assert.equal(mapRoom("TRAIN ROOM", []), "トレインルーム");
  assert.equal(mapRoom("train room", []), "トレインルーム");
  assert.equal(mapRoom("RETRO ROOM", []), null);
  assert.equal(mapRoom("RETRO ROOM", [{ kind: "room", pattern: "RETRO", value: "レトロルーム" }]), "レトロルーム");
});

test("プランの判定（素泊まり／朝食付き／混在・未知は推測しない）", () => {
  assert.equal(classifyPlan("【ファミリー】◆素泊り◆電車で遊びつくして電車で寝れる！【６名様まで】", []), "素泊まり");
  assert.equal(classifyPlan("素泊まりプラン", []), "素泊まり");
  assert.equal(classifyPlan("グループ素泊まりプラン", []), "素泊まり");
  assert.equal(classifyPlan("朝食付プラン", []), "朝食付き");
  assert.equal(classifyPlan("朝食付きプラン", []), "朝食付き");
  assert.equal(classifyPlan("朝食付き・夕食付き 2食プラン", []), null);
  assert.equal(classifyPlan("素泊まりor朝食付き選べます", []), null);
  assert.equal(classifyPlan("貸切プラン", []), null);
});

test("決済方法は確認できた表記だけ変換する", () => {
  assert.deepEqual(mapPayment(""), { method: null, known: false });
  assert.deepEqual(mapPayment("事前決済"), { method: "prepaid", known: true });
  assert.deepEqual(mapPayment("クレジット"), { method: null, known: false });
});

// ---------- 取り込み ----------

test("楽天トラベルの新規予約を登録する（未確認項目は推測しない）", async () => {
  const db = new FakeDb();
  const r = await ingestMessage(db, msg({ no: "NEW001", children: 1 }));
  assert.equal(r.result, "created");
  const row = [...db.reservations.values()][0];
  assert.equal(row.source, "rakuten");
  assert.equal(row.room_type, "トレインルーム");
  assert.equal(row.plan_id, "plan:1"); // 素泊まり
  assert.equal(row.checkin_time, "16:00");
  assert.equal(row.adults, 2);
  assert.equal(row.children, 0);
  assert.equal(row.infants, 0);
  assert.equal(row.children_total, 1); // 内訳は未確認
  assert.equal(row.address, "");
  assert.equal(row.payment_method, null); // 決済方法が空欄
  assert.equal(row.payment_amount, null); // 合計金額を現地支払額にしない
  assert.equal(row.total_amount, 33000);
  assert.equal(row.mail_managed, true);
  for (const k of ["pastStayCount", "paymentMethod", "childrenBreakdown", "address"])
    assert.ok(row.unconfirmed.includes(k), k);
  assert.equal(row.needs_review, false);
});

test("子供が0名なら内訳の未確認は付かない", async () => {
  const db = new FakeDb();
  await ingestMessage(db, msg({ no: "KID0", children: 0 }));
  const row = [...db.reservations.values()][0];
  assert.equal(row.children_total, null);
  assert.ok(!row.unconfirmed.includes("childrenBreakdown"));
});

test("じゃらんの新規・キャンセル、自社サイトのキャンセル", async () => {
  const db = new FakeDb();
  const site = "じゃらんnet(通常予約（非会員）)";
  assert.equal((await ingestMessage(db, msg({ site, no: "J1", sent: "2026年12月20日　10時00分00秒" }))).result, "created");
  assert.equal((await ingestMessage(db, msg({ site, no: "J1", type: "キャンセル", sent: "2026年12月21日　10時00分00秒" }))).result, "cancelled");
  const j = [...db.reservations.values()].find((r) => r.ext_booking_no === "J1")!;
  assert.equal(j.source, "jalan");
  assert.equal(j.status, "cancelled");

  const own = "じゃらんnet(自社予約・通常予約（非会員）)";
  await ingestMessage(db, msg({ site: own, no: "O1" }));
  assert.equal((await ingestMessage(db, msg({ site: own, no: "O1", type: "キャンセル", sent: "2026年12月22日　10時00分00秒" }))).result, "cancelled");
  const o = [...db.reservations.values()].find((r) => r.ext_booking_no === "O1")!;
  assert.equal(o.source, "own_site");
  assert.equal(o.status, "cancelled");
});

test("朝食付きプランを判別して登録する", async () => {
  const db = new FakeDb();
  await ingestMessage(db, msg({ no: "BF1", plan: "【朝食付】ゆったりプラン" }));
  assert.equal([...db.reservations.values()][0].plan_id, "plan:2");
});

test("同じメール（同じGmail ID）を再処理しても二重登録されない", async () => {
  const db = new FakeDb();
  const m = msg({ no: "DUP1" });
  assert.equal((await ingestMessage(db, m)).result, "created");
  assert.equal((await ingestMessage(db, m)).result, "duplicate");
  assert.equal(db.reservations.size, 1);
});

test("別のGmail IDで同じ内容の通知が来ても二重登録されない", async () => {
  const db = new FakeDb();
  await ingestMessage(db, msg({ no: "DUP2" }));
  assert.equal((await ingestMessage(db, msg({ no: "DUP2" }))).result, "duplicate");
  assert.equal(db.reservations.size, 1);
});

test("通知の順序逆転: キャンセルが先に届き、あとから新規通知が届いても復活しない", async () => {
  const db = new FakeDb();
  const c = await ingestMessage(db, msg({ no: "ORD1", type: "キャンセル", sent: "2026年12月21日　10時00分00秒" }));
  assert.equal(c.result, "cancelled_early");
  const row = [...db.reservations.values()][0];
  assert.equal(row.status, "cancelled");
  assert.equal(row.needs_review, true);
  const n = await ingestMessage(db, msg({ no: "ORD1", type: "予約", sent: "2026年12月20日　10時00分00秒" }));
  assert.equal(n.result, "stale");
  assert.equal([...db.reservations.values()][0].status, "cancelled");
});

test("キャンセル後に古い新規通知が再送されても復活しない", async () => {
  const db = new FakeDb();
  await ingestMessage(db, msg({ no: "RES1", sent: "2026年12月20日　10時00分00秒" }));
  await ingestMessage(db, msg({ no: "RES1", type: "キャンセル", sent: "2026年12月21日　10時00分00秒" }));
  const r = await ingestMessage(db, msg({ no: "RES1", sent: "2026年12月20日　10時00分00秒" }));
  assert.equal(r.result, "stale");
  assert.equal([...db.reservations.values()][0].status, "cancelled");
});

test("キャンセル後により新しい新規通知が来ても、自動では復活せず要確認にする", async () => {
  const db = new FakeDb();
  await ingestMessage(db, msg({ no: "RES2", sent: "2026年12月20日　10時00分00秒" }));
  await ingestMessage(db, msg({ no: "RES2", type: "キャンセル", sent: "2026年12月21日　10時00分00秒" }));
  const r = await ingestMessage(db, msg({ no: "RES2", sent: "2026年12月22日　10時00分00秒" }));
  assert.equal(r.result, "review");
  const row = [...db.reservations.values()][0];
  assert.equal(row.status, "cancelled");
  assert.equal(row.needs_review, true);
});

test("古いキャンセル通知は、より新しい新規通知で反映済みの予約を取り消さない", async () => {
  const db = new FakeDb();
  await ingestMessage(db, msg({ no: "OLDC", sent: "2026年12月22日　10時00分00秒" }));
  const r = await ingestMessage(db, msg({ no: "OLDC", type: "キャンセル", sent: "2026年12月21日　10時00分00秒" }));
  assert.equal(r.result, "stale");
  assert.equal([...db.reservations.values()][0].status, "confirmed");
});

test("未登録予約のキャンセルは記録され、要確認になる", async () => {
  const db = new FakeDb();
  const r = await ingestMessage(db, msg({ no: "NOREG", type: "キャンセル", sent: "2026年12月21日　10時00分00秒" }));
  assert.equal(r.result, "cancelled_early");
  assert.equal([...db.reservations.values()][0].needs_review, true);
});

test("未登録のキャンセルで、手入力の予約が重なる場合は紐付け確認に回す", async () => {
  const db = new FakeDb();
  db.addManual({ checkin_date: "2027-03-10", checkout_date: "2027-03-11" });
  const r = await ingestMessage(db, msg({ no: "MANC", type: "キャンセル" }));
  assert.equal(r.result, "review");
  assert.equal(db.reservations.size, 1); // 何も作らない
  assert.ok(db.logs.get("gm-" + seq)!.meta!.candidateIds);
});

test("手入力の予約と重複しそうな新規予約は登録せず要確認（氏名だけでは判断しない）", async () => {
  const db = new FakeDb();
  db.addManual({ checkin_date: "2027-03-10", checkout_date: "2027-03-11", guest_name: "全然違う名前" });
  const r = await ingestMessage(db, msg({ no: "MAN1" }));
  assert.equal(r.result, "review");
  assert.equal(db.reservations.size, 1);
});

test("重複を確認して「別の予約として登録」を選ぶと登録できる", async () => {
  const db = new FakeDb();
  db.addManual({ checkin_date: "2027-03-10", checkout_date: "2027-03-11" });
  const m = msg({ no: "MAN2" });
  await ingestMessage(db, m);
  const r = await ingestMessage(db, m, { reprocess: true, force: true });
  assert.equal(r.result, "created");
  assert.equal(db.reservations.size, 2);
});

test("手入力の予約に紐付けても、スタッフが入力した住所・メモ・決済方法・過去の宿泊回数は上書きされない", async () => {
  const db = new FakeDb();
  const manual = db.addManual({ checkin_date: "2027-03-10", checkout_date: "2027-03-11" });
  const m = msg({ no: "LINK1", note: "メール備考" });
  await ingestMessage(db, m);
  const r = await ingestMessage(db, m, { reprocess: true, linkTo: manual.id });
  assert.equal(r.result, "created");
  const row = db.reservations.get(manual.id)!;
  assert.equal(row.address, "東京都");
  assert.equal(row.note, "スタッフのメモ");
  assert.equal(row.payment_method, "onsite");
  assert.equal(row.payment_amount, 5000);
  assert.equal(row.past_stay_count, 3);
  assert.equal(row.guest_name, "手入力 太郎");
  assert.equal(row.ext_booking_no, "LINK1");
  assert.equal(row.mail_note, "メール備考"); // メール備考は別に保持
  assert.equal(db.reservations.size, 1);
});

test("紐付け後にキャンセル通知が来ると、手入力の予約がキャンセルされる", async () => {
  const db = new FakeDb();
  const manual = db.addManual({ checkin_date: "2027-03-10", checkout_date: "2027-03-11" });
  await ingestMessage(db, msg({ no: "LINK2", sent: "2026年12月20日　10時00分00秒" }), {}).catch(() => {});
  const m = msg({ no: "LINK2", sent: "2026年12月20日　10時00分00秒" });
  await ingestMessage(db, m, { reprocess: true, linkTo: manual.id });
  const c = await ingestMessage(db, msg({ no: "LINK2", type: "キャンセル", sent: "2026年12月23日　10時00分00秒" }));
  assert.equal(c.result, "cancelled");
  assert.equal(db.reservations.get(manual.id)!.status, "cancelled");
  assert.equal(db.reservations.get(manual.id)!.note, "スタッフのメモ");
});

test("未知の部屋タイプは登録せず要確認。変換ルール追加後の再処理で登録できる", async () => {
  const db = new FakeDb();
  const m = msg({ no: "ROOM1", room: "RETRO ROOM" });
  assert.equal((await ingestMessage(db, m)).result, "review");
  assert.equal(db.reservations.size, 0);
  db.rules.push({ kind: "room", pattern: "RETRO", value: "レトロルーム" });
  assert.equal((await ingestMessage(db, m, { reprocess: true })).result, "created");
  assert.equal([...db.reservations.values()][0].room_type, "レトロルーム");
});

test("複数部屋の予約は自動登録せず要確認", async () => {
  const db = new FakeDb();
  const r = await ingestMessage(db, msg({ no: "MULTI", rooms: "2" }));
  assert.equal(r.result, "review");
  assert.equal(db.reservations.size, 0);
});

test("未知のプランは推測せず分類なしで登録（原文は保持）", async () => {
  const db = new FakeDb();
  await ingestMessage(db, msg({ no: "PLAN9", plan: "夕朝食付き 2食プラン" }));
  const row = [...db.reservations.values()][0];
  assert.equal(row.plan_id, null);
  assert.equal(row.plan_name, "夕朝食付き 2食プラン");
  assert.ok(row.unconfirmed.includes("plan"));
});

test("未確認の予約元は原文を保持して要確認付きで登録", async () => {
  const db = new FakeDb();
  await ingestMessage(db, msg({ no: "SITE9", site: "一休.com" }));
  const row = [...db.reservations.values()][0];
  assert.equal(row.source, "other");
  assert.equal(row.ext_site, "一休.com");
  assert.equal(row.needs_review, true);
});

test("決済方法が空欄なら未確認。記載があれば反映（事前決済）", async () => {
  const db = new FakeDb();
  await ingestMessage(db, msg({ no: "PAY1", pay: "事前決済" }));
  const row = [...db.reservations.values()][0];
  assert.equal(row.payment_method, "prepaid");
  assert.ok(!row.unconfirmed.includes("paymentMethod"));
});

test("解析エラー（日付が読めない）は登録せず要確認＋本文を保存", async () => {
  const db = new FakeDb();
  const m = msg({ no: "ERR1" });
  m.body = m.body.replace(/チェックイン　：.*\n/, "チェックイン　：未定\n");
  const r = await ingestMessage(db, m);
  assert.equal(r.result, "review");
  assert.equal(db.reservations.size, 0);
  assert.ok(db.logs.get(m.id)!.raw_body);
});

test("予約変更の通知は自動反映せず要確認", async () => {
  const db = new FakeDb();
  const r = await ingestMessage(db, msg({ no: "CHG1", type: "変更" }));
  assert.equal(r.result, "review");
  assert.equal(db.reservations.size, 0);
});

test("内容が異なる同一予約番号の新規通知は上書きせず要確認", async () => {
  const db = new FakeDb();
  await ingestMessage(db, msg({ no: "DIFF1", sent: "2026年12月20日　10時00分00秒" }));
  const r = await ingestMessage(db, msg({ no: "DIFF1", adults: 4, sent: "2026年12月22日　10時00分00秒" }));
  assert.equal(r.result, "review");
  const row = [...db.reservations.values()][0];
  assert.equal(row.adults, 2);
  assert.equal(row.needs_review, true);
});

test("開発テスト用の予約番号は本番に登録しない", async () => {
  const db = new FakeDb();
  for (const no of ["RYa0nuddsk", "6LAWG9KU", "8TAVN4F9"]) {
    assert.equal((await ingestMessage(db, msg({ no }))).result, "test");
  }
  assert.equal(db.reservations.size, 0);
});

test("送信元がねっぱん！の通知アドレスでなければ登録しない", async () => {
  const db = new FakeDb();
  const r = await ingestMessage(db, msg({ no: "SPOOF" }, { from: "evil <attacker@example.com>" }));
  assert.equal(r.result, "skipped");
  assert.equal(db.reservations.size, 0);
});

test("メール認証に失敗したメールは登録しない／合格なら登録する", async () => {
  const db = new FakeDb();
  const bad = await ingestMessage(db, msg({ no: "AUTH1" }, { authResults: "mx.google.com; dkim=fail; spf=fail; dmarc=fail" }));
  assert.equal(bad.result, "skipped");
  const ok = await ingestMessage(db, msg({ no: "AUTH2" }, { authResults: "mx.google.com; dkim=pass header.i=@neppan.net; dmarc=pass" }));
  assert.equal(ok.result, "created");
});

test("取り込み開始日時より前のメールは登録しない", async () => {
  const db = new FakeDb();
  const r = await ingestMessage(db, msg({ no: "OLD1", sent: "2026年11月01日　10時00分00秒" }));
  assert.equal(r.result, "skipped");
  assert.equal(db.reservations.size, 0);
});

test("ドライランでは解析結果だけ記録し、予約は作らない。本番に切り替えると同じメールを登録できる", async () => {
  const db = new FakeDb();
  db.settings.mode = "dryrun";
  const m = msg({ no: "DRY1" });
  const r = await ingestMessage(db, m);
  assert.equal(r.result, "dryrun");
  assert.equal(db.reservations.size, 0);
  assert.ok(db.logs.get(m.id)!.parsed);
  db.settings.mode = "on";
  assert.equal((await ingestMessage(db, m)).result, "created");
});

test("自動同期OFFなら何もしない／ONでも開始日時が未設定ならドライラン扱い", async () => {
  const db = new FakeDb();
  db.settings.mode = "off";
  assert.equal((await ingestMessage(db, msg({ no: "OFF1" }))).result, "skipped");
  assert.equal(db.logs.size, 0);
  db.settings.mode = "on";
  db.settings.start_at = null;
  assert.equal((await ingestMessage(db, msg({ no: "OFF2" }))).result, "dryrun");
  assert.equal(db.reservations.size, 0);
});

test("通信エラー・DB障害時はエラーとして記録され、再送すれば登録できる（処理済みにしない）", async () => {
  const db = new FakeDb();
  const m = msg({ no: "RETRY1" });
  const orig = db.insertReservation.bind(db);
  db.insertReservation = async () => {
    throw new Error("network down");
  };
  await assert.rejects(() => ingestMessage(db, m));
  assert.equal(db.logs.get(m.id)!.result, "error");
  assert.equal(db.reservations.size, 0);
  db.insertReservation = orig;
  assert.equal((await ingestMessage(db, m)).result, "created");
});

test("同時に別の処理が同じ予約を先に登録していても、二重登録せず重複として扱う", async () => {
  const db = new FakeDb();
  db.raceOnce = true;
  const r = await ingestMessage(db, msg({ no: "RACE1" }));
  assert.equal(r.result, "duplicate");
  assert.equal(db.reservations.size, 1);
});

test("同じ部屋・期間に別のメール予約があれば、登録した上で要確認にする", async () => {
  const db = new FakeDb();
  await ingestMessage(db, msg({ no: "OV1" }));
  await ingestMessage(db, msg({ no: "OV2" }));
  const second = [...db.reservations.values()].find((r) => r.ext_booking_no === "OV2")!;
  assert.equal(second.needs_review, true);
});

// ============ キャンセル時の通知 ============
const NOW = Date.parse("2026-12-20T10:00:00+09:00");
const STAY = { checkin: "2027年01月20日（水）16時00分", checkout: "2027年01月21日（木）" };
const cancelMail = () => mail({ type: "キャンセル", no: "CXL001", ...STAY });

async function bookedDb() {
  const db = new FakeDb();
  await ingestMessage(db, { id: "n1", from: FROM, ...mail({ no: "CXL001", ...STAY }) });
  return db;
}
const cleaning = (assignees: string[], date = "2027-01-21") => ({
  id: `e-${date}`,
  date,
  title: "清掃",
  start_time: "10:00",
  end_time: "12:00",
  assignee_ids: assignees,
});

test("キャンセルで、その日のシフトに入っているスタッフと管理者へ通知し、シフトは変更しない", async () => {
  const db = await bookedDb();
  db.events = [cleaning(["staff-a", "staff-b"]), cleaning(["staff-a"], "2027-02-01")]; // 2件目は別の日
  const before = JSON.stringify(db.events);
  const r = await ingestMessage(db, { id: "n2", from: FROM, ...cancelMail() });
  assert.equal(r.result, "cancelled");
  assert.deepEqual(db.notices.map((n) => n.user_id).sort(), ["staff-a", "staff-b"]);
  const toStaff = db.pushes.filter((p) => p.title === "シフトがなくなりました");
  assert.equal(toStaff.length, 2);
  assert.match(toStaff[0].body, /1\/21 清掃（10:00〜12:00）/);
  const toOwner = db.pushes.find((p) => p.title === "予約がキャンセルされました");
  assert.deepEqual(toOwner?.to, ["owner-1"]);
  assert.match(toOwner!.body, /シフト2件・2名/);
  assert.equal(JSON.stringify(db.events), before, "シフト（予定）は変更しない");
});

test("影響するシフトがなくても、管理者にはキャンセルを通知する", async () => {
  const db = await bookedDb();
  await ingestMessage(db, { id: "n2", from: FROM, ...cancelMail() });
  assert.equal(db.notices.length, 0);
  assert.equal(db.pushes.length, 1);
  assert.match(db.pushes[0].body, /シフトへの影響はありません/);
});

test("同じ日・同じ業務が別の有効な予約でも必要なら、スタッフには通知しない", async () => {
  const db = await bookedDb();
  db.addManual({ checkin_date: "2027-01-20", checkout_date: "2027-01-21" }); // 同じ日程の別予約
  db.events = [cleaning(["staff-a"])];
  await ingestMessage(db, { id: "n2", from: FROM, ...cancelMail() });
  assert.equal(db.notices.length, 0);
});

test("依頼中（承認待ち）のスタッフにも通知する", async () => {
  const db = await bookedDb();
  db.requests = [{ id: "rq1", date: "2027-01-21", title: "清掃", start_time: "10:00", end_time: "12:00", to_user_id: "staff-b" }];
  await ingestMessage(db, { id: "n2", from: FROM, ...cancelMail() });
  assert.deepEqual(db.notices.map((n) => n.user_id), ["staff-b"]);
});

test("通知に失敗しても取り込みは成功し、毎日の処理が取りこぼしを通知する。二重には通知しない", async () => {
  const db = await bookedDb();
  const id = [...db.reservations.keys()][0];
  db.events = [cleaning(["staff-a"])];
  db.failNotify = true;
  const r = await ingestMessage(db, { id: "n2", from: FROM, ...cancelMail() });
  assert.equal(r.result, "cancelled", "通知の失敗で取り込みを失敗にしない");
  assert.equal(db.pushes.length, 0);
  db.failNotify = false;
  const d = await runDaily(db, NOW);
  assert.equal(d.swept, 1);
  assert.equal(db.notices.length, 1);
  const sent = db.pushes.length;
  assert.equal((await notifyCancellation(db, id, NOW)).skipped, "通知済みです");
  await runDaily(db, NOW);
  assert.equal(db.pushes.length, sent, "再実行しても増えない");
});

test("ドライラン・過去の予約では通知しない", async () => {
  const dry = new FakeDb();
  dry.settings.mode = "dryrun";
  await ingestMessage(dry, { id: "d1", from: FROM, ...mail({ no: "DRY001", ...STAY }) });
  await ingestMessage(dry, { id: "d2", from: FROM, ...cancelMail() });
  assert.equal(dry.pushes.length, 0);

  const past = new FakeDb();
  const row = past.addManual({ status: "cancelled", checkin_date: "2026-01-10", checkout_date: "2026-01-11" });
  assert.equal((await notifyCancellation(past, String(row.id), NOW)).skipped, "過去の予約です");
});

test("前日になっても承認がなければ管理者へ再通知（1回だけ）。承認済みは対象外", async () => {
  const db = new FakeDb();
  const base = { reservation_id: "r", start_time: "10:00", end_time: "12:00", shift_title: "清掃" };
  db.notices = [
    { id: "a", user_id: "staff-a", shift_date: "2026-12-21", acked_at: null, admin_reminded_at: null, ...base },
    { id: "b", user_id: "staff-b", shift_date: "2026-12-21", acked_at: "2026-12-20T09:00:00Z", admin_reminded_at: null, ...base },
    { id: "c", user_id: "staff-b", shift_date: "2026-12-25", acked_at: null, admin_reminded_at: null, ...base }, // まだ先
  ];
  const r = await runDaily(db, NOW); // 12/20 のうちに「明日（12/21）」を確認
  assert.equal(r.reminded, 1);
  assert.equal(db.pushes.length, 1);
  assert.deepEqual(db.pushes[0].to, ["owner-1"]);
  assert.match(db.pushes[0].body, /12\/21 清掃：山田さんがまだ承認していません/);
  assert.equal((await runDaily(db, NOW)).reminded, 0, "同じ通知で何度も再通知しない");
});

test("planNotices: 連泊の朝食など、複数日のシフトを展開して該当者を求める", () => {
  const tpl = [{ name: "朝食対応", timings: ["every_morning"], start_time: "07:00", end_time: "09:00" }];
  const evs = ["2027-01-21", "2027-01-22", "2027-01-23"].map((date, i) => ({
    id: `e${i}`,
    date,
    title: "朝食対応",
    start_time: "07:00",
    end_time: "09:00",
    assignee_ids: ["staff-a"],
  }));
  const r = planNotices({ id: "x", checkin_date: "2027-01-20", checkout_date: "2027-01-22" }, [], tpl, evs, [], "2026-12-20");
  assert.deepEqual(r.map((c) => c.date), ["2027-01-21", "2027-01-22"]); // 23日は対象外
});
