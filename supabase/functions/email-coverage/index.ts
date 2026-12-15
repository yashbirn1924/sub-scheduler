// Edge Function: email-coverage
// Sends each coverer their coverage schedule for a day, from the school's
// Google Workspace via the Gmail API (service account + domain-wide delegation).
//
// Security:
//   - verify_jwt is ON, but the public anon key is also a valid JWT, so this
//     function additionally requires a REAL signed-in user (checked against
//     Supabase Auth). Without that, anyone holding the site's anon key could
//     send mail from a school address.
//   - Recipients must be staff emails already in the `staff` table (read with
//     the caller's own token, so RLS applies). It can't be used to email
//     arbitrary addresses.
//   - The service-account key stays in the Edge Function secret store.
//
// Required secrets (already set for `freebusy`):
//   GOOGLE_SERVICE_ACCOUNT      full service-account JSON (as a string)
//   GOOGLE_IMPERSONATE_SUBJECT  Workspace user to send as (unless GMAIL_SENDER)
// Optional:
//   GMAIL_SENDER                Workspace address to send from instead
//   GMAIL_SENDER_NAME           display name, e.g. "Giddens Coverage"
// Google Admin console: the service account's domain-wide delegation must
// include the scope https://www.googleapis.com/auth/gmail.send (in ADDITION to
// calendar.freebusy).
//
// Request  (POST JSON): { messages: [{ to, subject, text }], test?: boolean }
//   test: every message goes to the signed-in admin instead, subject marked
//         "[TEST for <original address>]", so they can preview real delivery.
// Response (JSON):      { results: [{ to, ok, error? }] }  (same order as messages)

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const SCOPE = "https://www.googleapis.com/auth/gmail.send";
const MAX_MESSAGES = 60;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const enc = (s: string) => new TextEncoder().encode(s);
function b64(s: string): string { let bin = ""; for (const b of enc(s)) bin += String.fromCharCode(b); return btoa(bin); }

function pemToPkcs8(pem: string): ArrayBuffer {
  const body = pem.replace(/-----BEGIN PRIVATE KEY-----/, "").replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\\n/g, "").replace(/\s+/g, "");
  const bin = atob(body);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

// Service-account JWT-bearer flow, impersonating `subject`, scoped to gmail.send only.
async function getAccessToken(sa: any, subject: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claims = { iss: sa.client_email, sub: subject, scope: SCOPE, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 };
  const unsigned = `${b64url(enc(JSON.stringify(header)))}.${b64url(enc(JSON.stringify(claims)))}`;
  const key = await crypto.subtle.importKey("pkcs8", pemToPkcs8(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc(unsigned)));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64url(sig)}` }),
  });
  const data = await res.json();
  if (!res.ok) {
    const why = data.error_description || data.error || res.status;
    // unauthorized_client here almost always means the gmail.send scope isn't delegated yet
    throw new Error(data.error === "unauthorized_client"
      ? "Gmail sending isn't enabled yet: ask Giddens IT to add the gmail.send scope to the service account's domain-wide delegation."
      : `token: ${why}`);
  }
  return data.access_token;
}

const clean = (s: string) => String(s || "").replace(/[\r\n]+/g, " ").trim();   // no header injection
const encHeader = (s: string) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`;
const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

function buildMime(from: string, fromName: string, to: string, replyTo: string | null, subject: string, text: string): string {
  const lines = [
    `From: ${fromName ? `${encHeader(clean(fromName))} <${from}>` : from}`,
    `To: ${to}`,
    ...(replyTo ? [`Reply-To: ${replyTo}`] : []),
    `Subject: ${encHeader(clean(subject))}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    b64(text.replace(/\r?\n/g, "\r\n")).replace(/.{76}/g, "$&\r\n"),
  ];
  return lines.join("\r\n");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  try {
    // 1) Require a real signed-in user, not just the public anon key.
    const auth = req.headers.get("Authorization") || "";
    const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY");
    if (!url || !anon) return json({ error: "Server not configured (SUPABASE_URL / SUPABASE_ANON_KEY)." }, 500);
    const userRes = await fetch(`${url}/auth/v1/user`, { headers: { Authorization: auth, apikey: anon } });
    const user = userRes.ok ? await userRes.json() : null;
    if (!user || !user.id) return json({ error: "Sign in required." }, 401);

    // 2) Validate the request.
    const { messages, test } = await req.json().catch(() => ({}));
    if (!Array.isArray(messages) || messages.length === 0) return json({ error: "Provide messages[] (non-empty)." }, 400);
    if (messages.length > MAX_MESSAGES) return json({ error: `Max ${MAX_MESSAGES} emails per request.` }, 400);

    // 3) Recipients must be staff emails in the database (read with the caller's token -> RLS applies).
    const staffRes = await fetch(`${url}/rest/v1/staff?select=email&email=not.is.null`, { headers: { Authorization: auth, apikey: anon } });
    if (!staffRes.ok) return json({ error: `Could not read staff emails (${staffRes.status}).` }, 502);
    const allowed = new Set((await staffRes.json()).map((r: any) => String(r.email || "").trim().toLowerCase()));

    const saRaw = Deno.env.get("GOOGLE_SERVICE_ACCOUNT");
    const sender = Deno.env.get("GMAIL_SENDER") || Deno.env.get("GOOGLE_IMPERSONATE_SUBJECT");
    const senderName = Deno.env.get("GMAIL_SENDER_NAME") || "";
    if (!saRaw || !sender) return json({ error: "Server not configured (GOOGLE_SERVICE_ACCOUNT / GMAIL_SENDER)." }, 500);
    let sa: any;
    try { sa = JSON.parse(saRaw); } catch { return json({ error: "GOOGLE_SERVICE_ACCOUNT is not valid JSON." }, 500); }

    let token: string;
    try { token = await getAccessToken(sa, sender); }
    catch (e) { return json({ error: String((e as Error).message || e) }, 502); }

    const replyTo = user.email && EMAIL_RE.test(user.email) ? user.email : null;
    if (test && !replyTo) return json({ error: "Your login has no email address to send a test to." }, 400);
    const results = [];
    for (const m of messages) {
      const to = String(m?.to || "").trim();
      if (!EMAIL_RE.test(to)) { results.push({ to, ok: false, error: "invalid address" }); continue; }
      if (!allowed.has(to.toLowerCase())) { results.push({ to, ok: false, error: "not a staff email on the roster" }); continue; }
      const subject = (test ? `[TEST for ${to}] ` : "") + String(m.subject || "Coverage schedule").slice(0, 200);
      const text = String(m.text || "").slice(0, 20000);
      const raw = b64url(enc(buildMime(sender, senderName, test ? replyTo! : to, replyTo, subject, text)));
      const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ raw }),
      });
      if (r.ok) results.push({ to, ok: true });
      else {
        const err = await r.json().catch(() => ({}));
        results.push({ to, ok: false, error: err.error?.message || `Gmail ${r.status}` });
      }
    }
    return json({ results });
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
