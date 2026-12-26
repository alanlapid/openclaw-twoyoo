// The approval gate. Two locks, and a message needs both:
//  1. before_tool_call returns requireApproval, so OpenClaw asks the user and waits. No answer, no route, or an error: blocked.
//  2. An "allow once" leaves a grant for that call and that exact message. The tool refuses to run without it, so a call
//     that somehow skips the hook sends nothing.
import { createHash } from "node:crypto";
import { normalizeMessage, normalizeHandle, TwoyooError } from "./client.js";

const TITLE_MAX = 80, DESCRIPTION_MAX = 512; // the Gateway's own limits
const APPROVAL_TIMEOUT = 5 * 60_000, GRANT_LIFE = 60_000;
export const SEND_TOOL = "twoyoo_send";

/** How many people and which audience, in words too: not every chat app draws `scope`. */
const ONE = "(1 recipient, external)";

const digest = message => createHash("sha256").update(JSON.stringify([message.handle, message.text, message.from_name ?? null, message.reply_email ?? null])).digest("hex");

export function createGrants(now = Date.now) {
  const grants = new Map();
  return {
    give(callId, message) { grants.set(callId, { digest: digest(message), until: now() + GRANT_LIFE }); },
    /** True once, for the same call and the same message. */
    take(callId, message) {
      const grant = grants.get(callId); grants.delete(callId);
      for (const [id, g] of grants) if (g.until < now()) grants.delete(id);
      return grant !== undefined && grant.until >= now() && grant.digest === digest(message);
    },
  };
}

/** The whole message or nothing: a prompt that would cut the text is never shown. */
function prompt({ title, target, recipient, fields, text, onResolution }) {
  const head = fields.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).concat("Message:").join("\n") + "\n";
  const over = head.length + text.length - DESCRIPTION_MAX;
  if (over > 0) return { block: true, blockReason: `Not sent. Your user must see the whole message before it goes, and this one is ${over} characters too long for the approval prompt. Shorten it.` };
  return { requireApproval: {
    title: title.slice(0, TITLE_MAX), description: head + text, severity: "warning", timeoutMs: APPROVAL_TIMEOUT,
    allowedDecisions: ["allow-once", "deny"], // never "always"
    scope: { kind: "message-send", target, recipientCount: 1, recipients: [recipient], audience: "external" },
    ...(onResolution ? { onResolution } : {}),
  } };
}
const messagePrompt = (m, onResolution) => prompt({
  title: `Send this message to @${m.handle}?`, target: "twoyoo", recipient: `@${m.handle}`,
  fields: [["To", `@${m.handle} ${ONE}`], ["From", m.from_name], ["Reply email", m.reply_email]], text: m.text, onResolution,
});

/** The same two calls when the user also added twoyoo's MCP server by hand. OpenClaw names those tools <server>__<tool>. */
const MCP_SEND = /(?:^|_)send_to_handle$/, MCP_REQUEST = /twoyoo.*_submit_request$/i;

function requestPrompt(params) {
  const { type, title, details, email, handle, ...rest } = params ?? {};
  if (Object.keys(rest).length) throw new TwoyooError("invalid", "The request has fields that this plugin does not know.");
  // One text for the invisible-character check, with the twoyoo team as the reader.
  const { text } = normalizeMessage({ handle: "twoyoo", text: `${title}\n${details}` });
  const small = [type, email].map(v => (v === undefined ? undefined : normalizeMessage({ handle: "twoyoo", text: String(v) }).text.replaceAll("\n", " ")));
  return prompt({ title: "Send this request to the twoyoo team?", target: "twoyoo", recipient: "twoyoo team",
    fields: [["To", `the twoyoo team ${ONE}`], ["Type", small[0]], ["Reply email", small[1]], ["Your @", handle === undefined ? undefined : `@${normalizeHandle(handle)}`]], text });
}

export function createHook(grants) {
  return function beforeToolCall(event) {
    const name = event?.toolName;
    if (typeof name !== "string") return;
    const own = name === SEND_TOOL;
    if (!own && !MCP_SEND.test(name) && !MCP_REQUEST.test(name)) return;
    try {
      if (!own && MCP_REQUEST.test(name)) return requestPrompt(event.params);
      const message = normalizeMessage(event.params);
      if (!own) return messagePrompt(message);
      const callId = event.toolCallId;
      if (typeof callId !== "string" || !callId) return { block: true, blockReason: "Not sent: OpenClaw gave no call id to tie the approval to." };
      return messagePrompt(message, decision => { if (decision === "allow-once") grants.give(callId, message); });
    } catch (e) {
      return { block: true, blockReason: `Not sent. ${e instanceof TwoyooError ? e.message : "The message could not be checked."}` };
    }
  };
}
