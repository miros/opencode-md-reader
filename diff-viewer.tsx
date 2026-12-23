import type { Plugin } from "@opencode/plugin/tui"
import { generateSyntax } from "@opencode/theme/tui"
import type { ScrollBoxRenderable } from "@opentui/core"
import { createSignal, For, onCleanup, Show } from "solid-js"

type Group = { kind: "added" | "removed" | "context" | "header"; lines: string[] }

function groups(patch: string) {
  const result: Group[] = []
  for (const line of patch.split("\n")) {
    if (line.startsWith("@@ ")) {
      result.push({ kind: "header", lines: [line] })
      continue
    }
    if (!result.length || !line) continue
    if (line.startsWith("\\")) {
      result.push({ kind: "header", lines: [line] })
      continue
    }
    const kind = line[0] === "+" ? "added" : line[0] === "-" ? "removed" : "context"
    const last = result.at(-1)!
    if (last.kind === kind) last.lines.push(line.slice(1))
    else result.push({ kind, lines: [line.slice(1)] })
  }
  return result
}

export function DiffViewer(props: { context: Plugin.Context; title: string; patch: string; close: () => void }) {
  const { context, patch } = props
  const { renderer, theme } = context
  const syntax = generateSyntax(theme, renderer.nativeScene)
  onCleanup(() => void renderer.idle().then(() => syntax.destroy()))
  const changes = groups(patch)
  const [raw, setRaw] = createSignal(false)
  let scroll!: ScrollBoxRenderable

  context.keymap.layer(() => ({
    priority: 100,
    commands: [
      { bind: "up", run: () => scroll.scrollBy(-1) },
      { bind: "down", run: () => scroll.scrollBy(1) },
      { bind: "pageup", run: () => scroll.scrollBy(-1, "viewport") },
      { bind: "pagedown", run: () => scroll.scrollBy(1, "viewport") },
      { bind: "d", run: () => {
        setRaw(!raw())
        scroll.scrollTop = 0
      } },
      { bind: "q", run: props.close },
      { bind: "escape", run: props.close },
    ],
  }))

  return <box width="100%" height="100%" paddingX={2} backgroundColor={theme.background.base}>
    <box height={2} border={["bottom"]} borderColor={theme.border.base}>
      <text truncate fg={theme.text.base}>{props.title}</text>
    </box>
    <scrollbox ref={scroll} focusable={false} flexGrow={1} minHeight={0} scrollX={false}>
      <Show when={!raw() && changes.length} fallback={
        <text fg={theme.text.base} flexShrink={0}>{patch || "No changes"}</text>
      }>
        <For each={changes}>{group => {
          const { kind, lines } = group
          const content = lines.join("\n")
          if (kind === "header") return <text fg={theme.diff.text.hunkHeader} flexShrink={0}>{content}</text>
          const bg = kind === "context" ? theme.background.base : theme.diff.background[kind]
          return <box flexDirection="row" flexShrink={0} minHeight={1} backgroundColor={bg}>
            <text width={2} fg={theme.diff.text[kind]}>{kind === "added" ? "+" : kind === "removed" ? "−" : " "}</text>
            <markdown content={content} syntaxStyle={syntax} conceal fg={theme.markdown.text} bg={bg}
              flexGrow={1} flexBasis={0} minWidth={0}
              tableOptions={{ style: "grid", cellPaddingX: 1, borderColor: theme.border.base }} />
          </box>
        }}</For>
      </Show>
    </scrollbox>
    <box border={["top"]} borderColor={theme.border.base} flexShrink={0}>
      <text fg={theme.text.muted}>↑/↓ scroll   PgUp/PgDn page   d {raw() ? "formatted" : "raw"}   q/Esc close</text>
    </box>
  </box>
}
