import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { createGrants, createHook } from "./src/approval.js";
import { createTools } from "./src/tools.js";

// One set of grants for the process: OpenClaw may register the plugin more than once, for the hook and for the tools.
const grants = createGrants();

export default definePluginEntry({
  id: "twoyoo",
  name: "twoyoo: message any @handle with your approval",
  description: "Your agent writes to anyone's @handle. You approve every message before it goes.",
  register(api) {
    // First in line: once an approval is asked for, no other plugin can change the message.
    api.on("before_tool_call", createHook(grants), { priority: 1000 });
    for (const tool of createTools(() => api.pluginConfig, grants)) api.registerTool(tool);
  },
});
