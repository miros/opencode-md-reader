# opencode-md-reader

## Installation

Install the plugin with the OpenCode CLI:

```sh
opencode plugin add github:miros/opencode-md-reader#main
```

Or add it to `~/.config/opencode/opencode.json`:

```json
{
  "plugins": [
    "github:miros/opencode-md-reader#main"
  ]
}
```

## Usage

Run `/md` in OpenCode to open a Markdown file in the TUI viewer. You can also run **View Markdown** from the command palette.

- `/md` opens a file picker for `.md`, `.markdown`, and `.mdx` files in the current directory.
- `/md <path>` opens a specific file directly. Relative, absolute, `~/`, quoted, and `@path` paths work.

### Markdown comparisons in chat

Click `[📖 Diff]` to compute a comparison. The plugin runs `git diff` or `diff -u` when you click. The message stores only the arguments. Reopening a comparison uses the latest files and branch tips.

Compare a tracked file against `HEAD`:

```md-diff
git
README.md
```

Add one revision after the path to compare it with the working tree. Add two to compare those revisions in order:

```md-diff
git
README.md
main
HEAD
```

Compare two local files, including untracked files:

```md-diff
file
docs/old guide.md
docs/new guide.md
```

Use one argument per line and keep spaces literal. Relative paths start in the session directory. For another repository, use an absolute path such as `/home/user/project/docs/guide.md`. Git resolves revisions in the repository containing that file. File comparisons can mix relative and absolute paths.

Use branch names, tags, commit IDs, or ancestors such as `HEAD~1`. The plugin rejects options, shell expressions, parent traversal, and extra arguments. It checks local files for symbolic links and runs commands without a shell.

The viewer compares complete Markdown documents. It shows edits within paragraphs and simple list items. Removed words have a strikethrough. Added words appear in bold. Tables with the same column count share one grid. The viewer matches rows by the first cell and marks edits inside each cell. It shows both versions of changed code blocks.

Click a folded section to reveal unchanged text. Press `c` to expand or collapse all sections and `d` to inspect the raw patch. Use the arrow keys or Page Up and Page Down to scroll. Press `q` or `Esc` to return to chat.

