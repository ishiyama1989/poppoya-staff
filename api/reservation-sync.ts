// 予約メール連携API（Vercel Functions）
//
// GAS（Google Apps Script）から呼ばれる。認証は必須:
//   ・GASから … Authorization: Bearer <RESERVATION_SYNC_TOKEN>（Vercelの環境変数とGASのスクリプトプロパティに同じ値）
//   ・管理画面から（再処理）… Authorization: Bearer <ログイン中の管理者のアクセストークン>
//
// 必要な環境変数（Vercel）:
//   SUPABASE_URL                … SupabaseのURL（VITE_SUPABASE_URL でも可）
//   SUPABASE_SERVICE_ROLE_KEY   … service role キー（絶対にフロントやGitHubへ出さない）
//   RESERVATION_SYNC_TOKEN      … GAS用の合言葉（十分に長いランダム文字列）
//   ORG_ID                      … （任意）対象の組織ID。未設定なら最初の組織
import { timingSafeEqual } from "node:crypto";
import { serviceClient, resolveOrgId, SupabaseDb } from "./_lib/db.js";
import { effectiveMode, ingestMessage, type MailMessage } from "./_lib/ingest.js";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

function tokenOf(request: Request): string {
  const h = request.headers.get("authorization") ?? "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

interface Body {
  op?: unknown;
  ids?: unknown;
  message?: Record<string, unknown>;
  ok?: unknown;
  error?: unknown;
  logId?: unknown;
  action?: unknown;
  candidateId?: unknown;
}

const short = (e: unknown) => String((e as { message?: unknown })?.message ?? e).slice(0, 200);

export function GET() {
  return json(405, { ok: false, error: "method not allowed" });
}

export async function POST(request: Request): Promise<Response> {
  const token = tokenOf(request);
  if (!token) return json(401, { ok: false, error: "unauthorized" });

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return json(400, { ok: false, error: "invalid json" });
  }
  const op = String(body?.op ?? "");

  try {
    const sb = serviceClient();
    const org = await resolveOrgId(sb);
    const db = new SupabaseDb(sb, org);

    const expected = process.env.RESERVATION_SYNC_TOKEN ?? "";
    const isMachine = expected.length >= 16 && safeEqual(token, expected);

    // ---------- 管理画面からの操作（ログイン中の管理者のみ）----------
    if (op === "reprocess") {
      if (isMachine) return json(403, { ok: false, error: "forbidden" });
      const { data: u, error: ue } = await sb.auth.getUser(token);
      if (ue || !u.user) return json(401, { ok: false, error: "unauthorized" });
      const { data: prof } = await sb.from("profiles").select("role,org_id").eq("id", u.user.id).maybeSingle();
      if (!prof || prof.org_id !== org || prof.role !== "owner") return json(403, { ok: false, error: "forbidden" });

      const logId = String(body.logId ?? "");
      const action = String(body.action ?? "retry");
      const { data: log, error: le } = await sb
        .from("mail_import_log")
        .select("gmail_message_id,raw_body,meta,result")
        .eq("org_id", org)
        .eq("id", logId)
        .maybeSingle();
      if (le) throw le;
      if (!log || !log.raw_body) return json(404, { ok: false, error: "元のメール内容が残っていないため再処理できません" });
      const meta = (log.meta ?? {}) as { subject?: string; from?: string; receivedAt?: string };
      const candidateId = typeof body.candidateId === "string" ? body.candidateId : undefined;
      if (action === "link" && !candidateId) return json(400, { ok: false, error: "candidateId required" });

      const r = await ingestMessage(
        db,
        {
          id: log.gmail_message_id,
          from: meta.from ?? "",
          subject: meta.subject ?? "",
          body: log.raw_body,
          receivedAt: meta.receivedAt,
        },
        { reprocess: true, force: action === "force", linkTo: action === "link" ? candidateId : undefined }
      );
      return json(200, { ok: true, ...r });
    }

    // ---------- GASからの操作（合言葉が必要）----------
    if (!isMachine) return json(401, { ok: false, error: "unauthorized" });

    switch (op) {
      case "config": {
        const s = await db.getSettings();
        return json(200, {
          ok: true,
          mode: effectiveMode(s),
          startAt: s.start_at,
          syncRequested: !!s.sync_requested_at,
        });
      }
      case "start": {
        await sb
          .from("mail_import_settings")
          .update({ last_attempt_at: new Date().toISOString(), sync_requested_at: null, last_status: "running", updated_at: new Date().toISOString() })
          .eq("org_id", org);
        return json(200, { ok: true });
      }
      case "pending": {
        const ids: string[] = Array.isArray(body.ids) ? body.ids.map(String).slice(0, 300) : [];
        const s = await db.getSettings();
        const mode = effectiveMode(s);
        const rows = new Map((await db.getLogs(ids)).map((r) => [r.gmail_message_id, r]));
        const pending = ids.filter((id) => {
          const r = rows.get(id);
          if (!r) return true;
          if (r.result === "error") return true;
          if (r.result === "dryrun") return mode === "on";
          if (r.result === "processing") return Date.now() - Date.parse(String(r.updated_at)) > 5 * 60 * 1000;
          return false;
        });
        return json(200, { ok: true, pending });
      }
      case "ingest": {
        const m = body.message ?? {};
        const msg: MailMessage = {
          id: String(m.id ?? ""),
          from: String(m.from ?? ""),
          subject: String(m.subject ?? ""),
          body: String(m.body ?? ""),
          receivedAt: m.receivedAt ? String(m.receivedAt) : undefined,
          authResults: m.authResults ? String(m.authResults) : undefined,
        };
        if (!msg.id) return json(400, { ok: false, error: "message id required" });
        const r = await ingestMessage(db, msg);
        return json(200, { ok: true, ...r });
      }
      case "finish": {
        const ok = body.ok === true;
        const now = new Date().toISOString();
        await sb
          .from("mail_import_settings")
          .update({
            ...(ok ? { last_success_at: now } : {}),
            last_status: ok ? "ok" : "error",
            last_message: ok ? null : String(body.error ?? "").slice(0, 200) || "エラー",
            updated_at: now,
          })
          .eq("org_id", org);
        return json(200, { ok: true });
      }
      default:
        return json(400, { ok: false, error: "unknown op" });
    }
  } catch (e) {
    // 詳細（個人情報を含みうる内容）は返さず、短い説明だけにする。GASは失敗として扱い、次回再試行する
    return json(500, { ok: false, error: short(e) });
  }
}
