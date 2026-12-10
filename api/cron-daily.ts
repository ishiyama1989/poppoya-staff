// 毎日の定期処理（Vercel Cron から呼ばれる）
//  ・直近のキャンセルで通知できていないものを通知（取りこぼし救済）
//  ・前日（または当日）のシフトで、キャンセル通知を承認していないスタッフがいれば、管理者へ再通知
//
// 認証: Authorization: Bearer <CRON_SECRET>（Vercelが自動で付ける）。RESERVATION_SYNC_TOKEN でも呼べる（手動確認用）。
// 必要な環境変数: CRON_SECRET（十分に長いランダム文字列）、SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY
import { timingSafeEqual } from "node:crypto";
import { runDaily } from "./_lib/cancelNotice.js";
import { resolveOrgId, serviceClient, SupabaseDb } from "./_lib/db.js";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export async function GET(request: Request): Promise<Response> {
  const h = request.headers.get("authorization") ?? "";
  const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  const allowed = [process.env.CRON_SECRET ?? "", process.env.RESERVATION_SYNC_TOKEN ?? ""].filter((s) => s.length >= 16);
  if (!token || !allowed.some((s) => safeEqual(token, s))) return json(401, { ok: false, error: "unauthorized" });

  try {
    const sb = serviceClient();
    const db = new SupabaseDb(sb, await resolveOrgId(sb));
    const r = await runDaily(db);
    return json(200, { ok: true, ...r });
  } catch (e) {
    return json(500, { ok: false, error: String((e as { message?: unknown })?.message ?? e).slice(0, 200) });
  }
}
