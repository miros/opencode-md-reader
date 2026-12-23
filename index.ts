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
\`\`\`

When referencing a Markdown comparison, use a clickable md-diff block. The viewer computes the diff on click.
Put each argument on its own line. Keep spaces literal. Use session-relative Markdown paths in this project.
For another repository, use the absolute Markdown path. Git resolves revisions in that file's repository.
Do not include commands, flags, quotes, shell expressions, parent directories or patch text.
For Git, put git, the path, then zero to two revisions (branch, tag, commit, HEAD or HEAD~N).
No revisions compares HEAD to the working tree. One compares that revision to the working tree. Two compare those commits.
\`\`\`md-diff
git
README.md
main
HEAD
\`\`\`
For two local files, put file, the old path, then the new path:
\`\`\`md-diff
file
docs/before.md
docs/after.md
\`\`\``,
      })
    })
  },
})
