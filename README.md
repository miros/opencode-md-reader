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

### Clickable references in chat

Use an `md-view` code block with one local Markdown path and an optional GitHub-style heading anchor:

```md-view
README.md#installation
```

Click `[📖 View] README.md#installation` to jump to the Installation heading. Press `q` or `Esc` to return to the conversation.

Relative paths start in the session directory. Write spaces directly in the path without quotes. If the heading is missing, the viewer reports the error and shows the file from the top.


