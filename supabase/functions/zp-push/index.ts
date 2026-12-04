import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-zp-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const EMOJI: Record<string, string> = { David: "🐻", Feli: "🐋" };
const SECTION_TAB: Record<string, string> = { planner: "planen", todo: "todo", gallery: "galerie", calendar: "kalender" };

let cfg: Record<string, string> | null = null;
async function config() {
  if (cfg) return cfg;
  const { data } = await sb.from("zp_private").select("key,value");
  cfg = Object.fromEntries((data ?? []).map((r: any) => [r.key, r.value]));
  webpush.setVapidDetails("mailto:david@bfamilie.de", cfg.vapid_public, cfg.vapid_private);
  return cfg;
}

async function sendTo(filter: (q: any) => any, payload: Record<string, unknown>) {
  const { data: subs } = await filter(sb.from("zp_push_subs").select("*"));
  let sent = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 60 * 24 },
      );
      sent++;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) await sb.from("zp_push_subs").delete().eq("id", s.id);
      else console.error("push failed", e?.statusCode, e?.body);
    }
  }
  return sent;
}

function berlinDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(d); // YYYY-MM-DD
}
const toUTC = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
function occursOn(ev: any, day: string): boolean {
  const t = toUTC(day), start = toUTC(ev.date);
  const len = ev.end_date ? Math.max(0, (toUTC(ev.end_date) - start) / 86400000) : 0;
  if (ev.recurrence_end_date && t > toUTC(ev.recurrence_end_date) + len * 86400000) return false;
  if (t < start) return false;
  const diff = Math.round((t - start) / 86400000);
  const r = ev.recurrence;
  if (!r || r === "none") return diff <= len;
  for (let k = 0; k <= len; k++) {
    const d = diff - k;
    if (d < 0) break;
    if (r === "daily") return true;
    if (r === "weekly" && d % 7 === 0) return true;
    if (r === "biweekly" && d % 14 === 0) return true;
    if (r === "monthly") {
      const occ = new Date(t - k * 86400000);
      if (occ.getUTCDate() === +ev.date.slice(8, 10)) return true;
    }
  }
  return false;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const c = await config();
  const body = await req.json().catch(() => ({}));
  const isHook = req.headers.get("x-zp-secret") === c.hook_secret;

  // Test push from the app (user JWT)
  if (!isHook) {
    const token = (req.headers.get("authorization") ?? "").replace("Bearer ", "");
    const { data: u } = await sb.auth.getUser(token);
    const { data: m } = u?.user ? await sb.from("zp_members").select("name").eq("user_id", u.user.id).maybeSingle() : { data: null };
    if (!m) return new Response("forbidden", { status: 403, headers: CORS });
    const sent = await sendTo((q) => q.eq("author", m.name), {
      title: "Zukunftsplaner 💛", body: "Benachrichtigungen funktionieren!", url: "./", tag: "test",
    });
    return Response.json({ sent }, { headers: CORS });
  }

  if (body.type === "activity" && body.activity) {
    const a = body.activity;
    const sent = await sendTo((q) => q.neq("author", a.author), {
      title: `${EMOJI[a.author] ?? "💛"} ${a.author} hat etwas eingetragen`,
      body: a.message,
      url: `./#${SECTION_TAB[a.section] ?? ""}`,
      tag: `zp-${a.section}`,
    });
    return Response.json({ sent });
  }

  if (body.type === "custom" && body.title) {
    const sent = await sendTo((q) => q, { title: body.title, body: body.body ?? "", url: body.url ?? "./#timer", tag: body.tag ?? "zp-custom" });
    return Response.json({ sent });
  }

  if (body.type === "reminders") {
    const { data: events } = await sb.from("zp_events").select("*");
    const today = berlinDate(0), tomorrow = berlinDate(1);
    const lines: string[] = [];
    for (const [day, label] of [[today, "Heute"], [tomorrow, "Morgen"]]) {
      for (const ev of (events ?? []).filter((e: any) => occursOn(e, day))) {
        const time = ev.all_day ? "ganztägig" : `${ev.start_time} Uhr`;
        lines.push(`${label}: ${ev.important ? "⭐ " : ""}${ev.title} (${time})`);
      }
    }
    if (!lines.length) return Response.json({ sent: 0 });
    const sent = await sendTo((q) => q, {
      title: "📅 Eure Termine", body: lines.join("\n"), url: "./#kalender", tag: `zp-rem-${today}`,
    });
    return Response.json({ sent, lines });
  }
  return Response.json({ ok: true });
});
