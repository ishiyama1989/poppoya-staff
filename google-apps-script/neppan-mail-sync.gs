/**
 * ねっぱん！の予約通知メールを Gmail から読み取り、予約連携API（Vercel）へ送る。
 *
 * ■ 安全のための設計
 *  - Gmail は「読み取り専用」の権限（gmail.readonly）だけを使う。
 *    メールの既読/未読の変更・ラベル付け・削除は、権限上できない（このスクリプトも行わない）。
 *  - 処理済みかどうかはメールではなくサーバー側（Gmailのメッセージ番号）で管理する。
 *  - 送信先は自分たちのAPIだけ。メール本文を命令として実行することはない。
 *  - 合言葉（API_TOKEN）はスクリプトプロパティにだけ保存し、コードには書かない。
 *  - トリガーは1分ごとに「設定の確認」だけを行い、実際の同期は原則5分間隔
 *    （管理画面の「今すぐ同期」が押されたときは次の確認ですぐ実行）。
 *
 * セットアップの詳細は docs/予約メール連携セットアップ.md を参照。
 *
 * スクリプトプロパティ（プロジェクトの設定 → スクリプト プロパティ）:
 *   API_URL   … https://poppoya-staff.vercel.app/api/reservation-sync
 *   API_TOKEN … Vercelの環境変数 RESERVATION_SYNC_TOKEN と同じ値
 */

var SENDER = 'auto-mail-sender@neppan.net';
var SYNC_INTERVAL_MS = 5 * 60 * 1000; // 通常の同期間隔
var MAX_LIST = 200; // 1回に確認するメールの最大数（新しい順）
var MAX_INGEST_PER_RUN = 25; // 1回に送信するメールの最大数（実行時間切れ防止）

/** 一度だけ手動で実行する。1分ごとに tick を動かすトリガーを作る */
function installTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'tick') ScriptApp.deleteTrigger(triggers[i]);
  }
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(1).create();
  Logger.log('1分ごとのトリガーを設定しました');
}

/** 1分ごとに呼ばれる。設定を見て、同期すべきときだけ同期する */
function tick() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // すでに別の実行が動いている
  try {
    var props = PropertiesService.getScriptProperties();
    var config = api_({ op: 'config' });
    if (!config.ok || config.mode === 'off') return;

    var last = Number(props.getProperty('LAST_RUN_MS') || 0);
    var due = Date.now() - last >= SYNC_INTERVAL_MS;
    if (!config.syncRequested && !due) return;

    props.setProperty('LAST_RUN_MS', String(Date.now()));
    syncNow_(config);
  } finally {
    lock.releaseLock();
  }
}

/** 手動で今すぐ動かしたいとき用（エディタから実行） */
function syncManually() {
  var config = api_({ op: 'config' });
  if (!config.ok || config.mode === 'off') {
    Logger.log('自動同期がOFFです（管理画面で変更できます）');
    return;
  }
  syncNow_(config);
}

function syncNow_(config) {
  api_({ op: 'start' });

  var failures = 0;
  var sent = 0;
  var lastError = '';
  try {
    var ids = listMessageIds_(config.startAt);
    var pending = ids.length > 0 ? api_({ op: 'pending', ids: ids }).pending || [] : [];

    for (var i = 0; i < pending.length && i < MAX_INGEST_PER_RUN; i++) {
      try {
        var message = readMessage_(pending[i]);
        var res = api_({ op: 'ingest', message: message });
        if (!res.ok) {
          failures++;
          lastError = res.error || 'ingest failed';
        } else {
          sent++;
        }
      } catch (e) {
        failures++;
        lastError = String(e).slice(0, 150);
        // 原因調査用（メールの番号とエラーだけ。本文などの個人情報は出さない）
        Logger.log('失敗: メールID ' + pending[i] + ' / ' + lastError);
      }
    }
  } catch (e) {
    failures++;
    lastError = String(e).slice(0, 150);
  }

  // 本文などの個人情報はログに出さない（件数だけ）
  Logger.log('送信: ' + sent + '件 / 失敗: ' + failures + '件');
  api_({ op: 'finish', ok: failures === 0, error: lastError });
}

/** ねっぱん！からのメールのIDを新しい順に取得する（既読・未読は問わない） */
function listMessageIds_(startAtIso) {
  var q = 'from:' + SENDER;
  if (startAtIso) {
    // 取り込み開始日の前日から（日付単位で粗く絞り、細かい日時の判定はサーバー側で行う）
    var d = new Date(new Date(startAtIso).getTime() - 24 * 3600 * 1000);
    q += ' after:' + Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy/MM/dd');
  } else {
    q += ' newer_than:30d'; // 開始日時が未設定のとき（ドライラン）は直近30日だけ
  }
  var ids = [];
  var pageToken;
  do {
    var r = Gmail.Users.Messages.list('me', { q: q, maxResults: 100, pageToken: pageToken });
    var msgs = r.messages || [];
    for (var i = 0; i < msgs.length; i++) ids.push(msgs[i].id);
    pageToken = r.nextPageToken;
  } while (pageToken && ids.length < MAX_LIST);
  return ids.slice(0, MAX_LIST);
}

/** メール1通を読み取り、APIへ送る形にする（読み取りのみ。メールは一切変更しない） */
function readMessage_(id) {
  var m = Gmail.Users.Messages.get('me', id, { format: 'full' });
  var headers = {};
  var authResults = '';
  var hs = (m.payload && m.payload.headers) || [];
  for (var i = 0; i < hs.length; i++) {
    var name = hs[i].name.toLowerCase();
    if (name === 'authentication-results' && !authResults) authResults = hs[i].value; // 一番上（Gmailが付けたもの）
    if (!headers[name]) headers[name] = hs[i].value;
  }
  return {
    id: id,
    from: headers['from'] || '',
    subject: headers['subject'] || '',
    body: extractBody_(m.payload),
    receivedAt: m.internalDate ? new Date(Number(m.internalDate)).toISOString() : '',
    authResults: authResults,
  };
}

/** text/plain を優先して本文を取り出す（なければ text/html のタグを除く） */
function extractBody_(payload) {
  var plain = findPart_(payload, 'text/plain');
  if (plain) return decodePart_(plain);
  var html = findPart_(payload, 'text/html');
  if (html) {
    return decodePart_(html)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>');
  }
  return '';
}

function findPart_(part, mime) {
  if (!part) return null;
  if (part.mimeType === mime && part.body && part.body.data) return part;
  var parts = part.parts || [];
  for (var i = 0; i < parts.length; i++) {
    var found = findPart_(parts[i], mime);
    if (found) return found;
  }
  return null;
}

/** Base64URLの本文を、メールの文字コード（UTF-8 / ISO-2022-JP など）で文字列にする */
function decodePart_(part) {
  var charset = 'UTF-8';
  var hs = part.headers || [];
  for (var i = 0; i < hs.length; i++) {
    if (hs[i].name.toLowerCase() === 'content-type') {
      var m = /charset="?([^";\s]+)"?/i.exec(hs[i].value);
      if (m) charset = m[1];
    }
  }
  var bytes = base64UrlToBytes_(part.body.data);
  try {
    return Utilities.newBlob(bytes).getDataAsString(charset);
  } catch (e) {
    return Utilities.newBlob(bytes).getDataAsString('UTF-8');
  }
}

/**
 * Gmail の Base64URL を、形式をそろえてからバイト列にする。
 * （改行や末尾の「=」の有無などが違っても変換できるようにする。Utilities.base64DecodeWebSafe は
 *   形式が少し違うと「文字列をデコードできませんでした」で失敗するため）
 */
function base64UrlToBytes_(data) {
  if (Array.isArray(data)) return data; // Gmailがバイトの配列で返す場合は、そのまま使う
  var s = String(data)
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .replace(/[^A-Za-z0-9+\/]/g, ''); // 改行・空白・「=」などを除く
  while (s.length % 4 !== 0) s += '=';
  return Utilities.base64Decode(s);
}

/** 予約連携APIへ送る（失敗時は例外）。戻り値はJSON */
function api_(payload) {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('API_URL');
  var token = props.getProperty('API_TOKEN');
  if (!url || !token) throw new Error('スクリプトプロパティ API_URL / API_TOKEN が未設定です');

  var lastError;
  for (var attempt = 0; attempt < 3; attempt++) {
    try {
      var res = UrlFetchApp.fetch(url, {
        method: 'post',
        contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + token },
        payload: JSON.stringify(payload),
        muteHttpExceptions: true,
      });
      var code = res.getResponseCode();
      if (code >= 500) throw new Error('HTTP ' + code); // サーバー側の一時的な失敗は再試行
      return JSON.parse(res.getContentText());
    } catch (e) {
      lastError = e;
      Utilities.sleep(1000 * (attempt + 1));
    }
  }
  throw lastError;
}
