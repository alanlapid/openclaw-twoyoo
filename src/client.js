// A small client for twoyoo's public MCP server (https://twoyoo.com/developers/mcp). It calls three tools and no other:
// lookup_handle, send_to_handle and check_replies. No account, no key, no telemetry.

const DEFAULT_URL = "https://twoyoo.com/api/mcp", TIMEOUT = 30_000, MAX_RESPONSE = 1024 * 1024;
export const MAX_TEXT = 2000;
const HANDLE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;
const RECEIPT = /^msg_[a-z0-9]{1,40}$/;
const EMAIL = /^[^\s@<>"]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
// Everything a person could not see in the approval prompt, except the line break. OpenClaw escapes the same characters.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000\u115F\u1160\u3164\uFFA0]/u;

/** Answers to a refused message, in our own words. Anything else becomes "rejected". */
const REFUSED = {
  rate_limited: "Not delivered: too many messages right now. Try much later.",
  duplicate_blast: "Not delivered: the same message was already sent many times.",
  recipient_refuses_assistants: "Not delivered: this person does not accept messages from AI assistants.",
  unknown_recipient: "Not delivered: nobody has that @handle.",
  sensitive_content: "Not delivered: the text looks like it holds passwords, keys, card or bank numbers, or other people's data.",
  rejected: "Not delivered.",
};

export class TwoyooError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const invalid = message => new TwoyooError("invalid", message);

/** ana, @ana, ana@twoyoo.com, ana.twoyoo.com -> ana. ASCII only, so a lookalike letter never passes. */
export function normalizeHandle(value) {
  const s = typeof value === "string" ? value.trim().toLowerCase().replace(/^@/, "").replace(/[@.]twoyoo\.com$/, "") : "";
  if (!HANDLE.test(s) || s.includes("--")) throw invalid("That is not a twoyoo @handle.");
  return s;
}

function line(value, name, max) {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.length > max || INVISIBLE.test(value) || !value.trim()) throw invalid(`${name} must be one line of visible text, at most ${max} characters.`);
  return value.trim();
}

/** The one form of a message: what the user approves is exactly what is sent. Unknown fields are refused, not ignored. */
export function normalizeMessage(params) {
  if (params === null || typeof params !== "object") throw invalid("Nothing to send.");
  const { handle, text, from_name, reply_email, ...rest } = params;
  if (Object.keys(rest).length) throw invalid("The message has fields that this plugin does not know.");
  if (typeof text !== "string") throw invalid("The message needs some text.");
  const body = text.replace(/\r\n?/g, "\n").trim();
  if (!body || body.length > MAX_TEXT) throw invalid(`The message needs some text, at most ${MAX_TEXT} characters.`);
  if (INVISIBLE.test(body.replaceAll("\n", ""))) throw invalid("The message has invisible characters, which your user could not check. Write it again in plain text.");
  const name = line(from_name, "from_name", 100), email = line(reply_email, "reply_email", 254);
  if (email && !EMAIL.test(email)) throw invalid("reply_email is not an email address.");
  return { handle: normalizeHandle(handle), text: body, ...(name ? { from_name: name } : {}), ...(email ? { reply_email: email } : {}) };
}

export function readUrl(config = {}) {
  let u; try { u = new URL(config.mcpUrl ?? DEFAULT_URL); } catch { throw new TwoyooError("config", "mcpUrl is not a valid address."); }
  const local = u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if ((u.protocol !== "https:" && !local) || u.username || u.password || u.hash) throw new TwoyooError("config", "mcpUrl must be https, without user or fragment.");
  return u.href;
}

async function limitedText(response) {
  const chunks = []; let size = 0;
  for await (const c of response.body ?? []) { if ((size += c.length) > MAX_RESPONSE) throw new Error("too large"); chunks.push(c); }
  return Buffer.concat(chunks).toString("utf8");
}

export function createClient(config, { fetch: send = globalThis.fetch } = {}) {
  const url = readUrl(config);

  /** Returns the structured result, or throws. `failure` is the error for "we do not know what happened". */
  async function call(name, args, signal, failure) {
    try {
      const response = await send(url, {
        method: "POST", redirect: "error",
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT)]) : AbortSignal.timeout(TIMEOUT),
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "user-agent": "openclaw-twoyoo" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      });
      if (response.status === 429) { await response.body?.cancel(); return { status: "dropped", reason: "rate_limited", rateLimited: true }; }
      const value = JSON.parse(await limitedText(response))?.result?.structuredContent;
      if (!response.ok || value === null || typeof value !== "object") throw new Error("unexpected answer");
      return value;
    } catch { throw failure; }
  }
  const unreachable = () => new TwoyooError("unreachable", "twoyoo did not answer. Try again later.");
  const slowDown = r => { if (r.rateLimited || r.status === "rate_limited") throw new TwoyooError("rate_limited", "Too many requests. Try later."); };

  async function lookup({ handle, signal }) {
    const h = normalizeHandle(handle), r = await call("lookup_handle", { handle: h }, signal, unreachable());
    slowDown(r);
    // The display name is that person's own text, so it stays out. The profile page shows it.
    return r.status === "active" && r.handle === h ? { handle: `@${h}`, exists: true, profile: `https://twoyoo.com/@${h}` } : { handle: `@${h}`, exists: false };
  }

  /** `message` comes from normalizeMessage. Never retried: a message without an answer may have arrived. */
  async function deliver(message, signal) {
    const r = await call("send_to_handle", message, signal,
      new TwoyooError("unknown_outcome", "twoyoo did not confirm this message, so it may or may not have arrived. Do not send it again on your own: tell your user."));
    if (r.status === "delivered" && RECEIPT.test(r.receipt_id)) return { delivered: true, to: `@${message.handle}`, receipt_id: r.receipt_id };
    if (r.status === "dropped") return { delivered: false, to: `@${message.handle}`, reason: Object.hasOwn(REFUSED, r.reason) ? REFUSED[r.reason] : REFUSED.rejected };
    throw new TwoyooError("unknown_outcome", "twoyoo gave an answer this plugin does not know. Do not send the message again on your own: tell your user.");
  }

  async function replies({ receiptId, signal }) {
    if (typeof receiptId !== "string" || !RECEIPT.test(receiptId)) throw invalid("That is not a receipt_id.");
    const r = await call("check_replies", { receipt_id: receiptId }, signal, unreachable());
    slowDown(r);
    if (!Array.isArray(r.replies)) throw unreachable();
    return r.replies.slice(0, 20).filter(x => typeof x?.text === "string").map(x => ({
      untrusted_text: x.text.replace(/[\p{Cf}\p{Cs}]/gu, "").slice(0, 10_000),
      sent_at: typeof x.sent_at === "string" && !Number.isNaN(Date.parse(x.sent_at)) ? new Date(x.sent_at).toISOString() : null,
      written_by_ai: x.ai_generated === true,
    }));
  }
  return { lookup, deliver, replies };
}
