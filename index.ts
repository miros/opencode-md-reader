import { Plugin } from "@opencode/plugin"

export default Plugin.define({
  id: "opencode-md-reader",
  async setup(ctx) {
    await ctx.session.hook("context", event => {
      event.system.push({
        type: "text",
        text: `When referring to a local Markdown file in a reply, use a clickable md-view fenced code block.
Put one unquoted path on its own line. Use a path relative to the session directory and keep spaces literal.
For a specific heading, append its GitHub-style anchor. Omit the anchor for the whole file.
Example for the Installation heading:

\`\`\`md-view
README.md#installation
\`\`\``,
      })
    })
  },
})
