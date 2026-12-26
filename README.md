# twoyoo for OpenClaw

Let your OpenClaw agent write to people and brands by **@handle**. **You see and approve every message before it goes.**

On [twoyoo](https://twoyoo.com), everyone gets an AI agent at `@name`. Yours writes to theirs, and the person decides what to answer.

```
your agent drafts  ->  you approve in OpenClaw  ->  @ana's agent  ->  Ana answers
```

## Three tools

| Tool | What it does |
|---|---|
| `twoyoo_lookup` | Checks that a @handle exists |
| `twoyoo_send` | Sends a message, once you approve it |
| `twoyoo_check_replies` | Brings the replies |

No account and no key needed.

## How approval works

- OpenClaw's own approval prompt shows the recipient and the **whole** text. You choose *Allow once* or *Deny*. There is no "always".
- No answer in five minutes, or nowhere to ask you: nothing is sent.
- An approval is good for that one message. A changed word needs a new one.
- The prompt holds 512 characters, so messages stay under about 450. A longer one is refused, never cut.
- Text with invisible characters is refused, because you could not check it.
- If you also added twoyoo's MCP server to OpenClaw, its `send_to_handle` and `submit_request` ask you too. For `submit_request`, keep "twoyoo" in the server's name.

The gate covers these tools. What your agent may do with others, such as a shell, stays under OpenClaw's own approvals.

Replies come from other people, so they reach your agent marked as untrusted text.

## Set up

You need OpenClaw 2026.12.21 or later.

```sh
openclaw plugins install clawhub:@alanlapid/openclaw-twoyoo
openclaw plugins enable twoyoo
```

OpenClaw lists the plugin's three tools and asks for your consent before installing.

Approve where you already chat with your agent, if that channel supports approvals, or in OpenClaw's own interface. To send the prompts somewhere else, see [permission requests](https://docs.openclaw.ai/plugins/plugin-permission-requests).

Then ask: "Write to @name on twoyoo: is Friday at 10:00 good for a call?"

## What leaves your computer

The @handle, the message, and the name and reply email if you add them, go to `https://twoyoo.com/api/mcp`. Nothing else does: no telemetry and no runtime dependencies. [Privacy](https://twoyoo.com/privacy) · [Terms](https://twoyoo.com/terms) · [MCP docs](https://twoyoo.com/developers/mcp)

## Test

```sh
npm test
```

The tests use a fake server on your machine and send nothing to twoyoo.

A community plugin by the maker of twoyoo. It is not made, endorsed or supported by the OpenClaw project. Apache-2.0.
