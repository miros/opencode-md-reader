import { Plugin } from "@opencode/plugin"

export default Plugin.define({
  id: "opencode-md-reader",
  async setup(ctx) {
    await ctx.session.hook("context", event => {
      event.system.push({
        type: "text",
        text: `# Markdown links

The user's terminal turns the fenced blocks below into clickable links. Put each argument on its own line, exactly as written, without quotes or escaping. Use paths relative to the session directory, or absolute paths for files outside it. Do not use \`..\` in md-diff paths.

## md-view: open a file

Use it whenever you refer the user to a local Markdown file. Add a GitHub-style anchor to open a specific heading.

\`\`\`md-view
README.md#installation
\`\`\`

## md-diff: compare versions

Use it whenever you refer to changes in a Markdown file. After you edit tracked Markdown files, end the reply with one block per file. For a new untracked file, use md-view instead. The diff is computed on click, so do not paste patch text.

Compare Git versions: \`git\`, the path, then up to two revisions (branch, tag, commit or HEAD~N).
- No revision: HEAD to working tree
- One revision: that revision to working tree
- Two revisions: first to second

\`\`\`md-diff
git
README.md
main
HEAD
\`\`\`

Compare two local files: \`file\`, the old path, then the new path.

\`\`\`md-diff
file
docs/before.md
docs/after.md
\`\`\``,
      })
    })
  },
})
