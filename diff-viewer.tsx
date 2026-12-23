import type { Plugin } from "@opencode/plugin/tui"
import { generateSyntax } from "@opencode/theme/tui"
import { MouseButton, StyledText, TextAttributes, TextTableRenderable, type ScrollBoxRenderable, type TextChunk } from "@opentui/core"
import type { Token, Tokens } from "marked"
import { createSignal, For, onCleanup, Show } from "solid-js"
import { changed, compareDocuments, compareItems, compareRows, compareWords, type Block, type Section } from "./comparison"

type Theme = Plugin.Context["theme"]

function inline(theme: Theme, old: Token[], current: Token[], bold = false) {
  const chunks: TextChunk[] = []
  let deleting = false
  for (const { before, after } of compareWords(old, current)) {
    const word = (after ?? before)!
    const kind = !after ? "removed" : !before ? "added" : undefined
    const { styles, text } = word
    let attributes = bold || styles.includes("strong") ? TextAttributes.BOLD : 0
    if (styles.includes("em")) attributes |= TextAttributes.ITALIC
    if (word.href) attributes |= TextAttributes.UNDERLINE
    if (styles.includes("del") || kind === "removed") attributes |= TextAttributes.STRIKETHROUGH
    if (kind === "added") attributes |= TextAttributes.BOLD
    const fg = kind ? theme.diff.text[kind] : word.href ? theme.markdown.linkText :
      styles.includes("codespan") ? theme.markdown.code : theme.markdown.text
    const bg = kind && theme.diff.background[kind]
    if (deleting && kind === "added" && !/^\s/.test(text) && !chunks.at(-1)?.text.endsWith(" ")) {
      chunks.push({ __isChunk: true, text: " " })
    }
    deleting = kind === "removed"
    const last = chunks.at(-1)
    if (last && last.fg === fg && last.bg === bg && last.attributes === attributes) last.text += text
    else chunks.push({ __isChunk: true, text, fg, bg, attributes })
  }
  return chunks
}

function rawPatch(theme: Theme, patch: string) {
  const { text, background } = theme.diff
  let inHunk = false
  return new StyledText(patch.split(/(?<=\n)/).map((line): TextChunk => {
    const chunk = { __isChunk: true, text: line } as const
    if (line.startsWith("@@")) {
      inHunk = true
      return { ...chunk, fg: text.hunkHeader }
    }
    if (!inHunk) return { ...chunk, fg: theme.text.muted }
    if (line.startsWith("+")) return { ...chunk, fg: text.added, bg: background.added }
    if (line.startsWith("-")) return { ...chunk, fg: text.removed, bg: background.removed }
    return { ...chunk, fg: text.context }
  }))
}

function table(context: Plugin.Context, before: Tokens.Table, after: Tokens.Table) {
  const { theme } = context
  const rows = [{ before: before.header, after: after.header }, ...compareRows(before, after)]
  const content = rows.map((row, i) => after.header.map((_, column) => {
    const old = row.before?.[column]
    const current = row.after?.[column]
    const chunks = inline(theme, old?.tokens ?? [], current?.tokens ?? [], i === 0)
    if (!column && (!row.before || !row.after)) {
      chunks.unshift({ __isChunk: true, text: row.after ? "+ " : "− ",
        fg: row.after ? theme.diff.text.added : theme.diff.text.removed })
    }
    return chunks
  }))
  return new TextTableRenderable(context.renderer, {
    content, width: "100%", flexShrink: 0, wrapMode: "word", columnFitter: "balanced",
    columnWidthMode: "full", columnAlignments: after.align.map(value => value ?? "left"),
    border: true, outerBorder: true, borderColor: theme.border.base, cellPaddingX: 1,
  })
}

export function DiffViewer(props: { context: Plugin.Context; title: string; before: string; after: string; patch: string; close: () => void }) {
  const { context, patch } = props
  const { renderer, theme } = context
  const syntax = generateSyntax(theme, renderer.nativeScene)
  onCleanup(() => void renderer.idle().then(() => syntax.destroy()))
  const sections = patch ? compareDocuments(props.before, props.after) : []
  const count = sections.reduce((sum, section) => sum + section.blocks.filter(changed).length, 0)
  const [expanded, setExpanded] = createSignal(false)
  const [raw, setRaw] = createSignal(false)
  let scroll!: ScrollBoxRenderable

  function editedText(old: Token[], current: Token[]) {
    const content = new StyledText(inline(theme, old, current))
    return <text flexGrow={1} flexBasis={0} minWidth={0} ref={text => { text.content = content }} />
  }

  function markdown(block: Token, kind?: "added" | "removed") {
    const bg = kind ? theme.diff.background[kind] : theme.background.base
    return <box flexDirection="row" flexShrink={0} backgroundColor={bg}>
      <text width={2} fg={kind ? theme.diff.text[kind] : theme.text.muted}>{kind === "added" ? "+" : kind === "removed" ? "−" : " "}</text>
      <markdown content={block.raw.trimEnd()} syntaxStyle={syntax} conceal fg={theme.markdown.text} bg={bg}
        flexGrow={1} flexBasis={0} minWidth={0}
        tableOptions={{ style: "grid", cellPaddingX: 1, borderColor: theme.border.base }} />
    </box>
  }

  function render(block: Block) {
    const { before, after } = block
    if (!before) return markdown(after!, "added")
    if (!after) return markdown(before, "removed")
    if (!changed(block)) return markdown(after)
    if (before.type === "table" && after.type === "table" && before.header.length === after.header.length) {
      return <box flexShrink={0} ref={box => { box.add(table(context, before as Tokens.Table, after as Tokens.Table)) }} />
    }
    if (before.type === "paragraph" && after.type === "paragraph" && before.tokens && after.tokens) {
      return <box flexDirection="row" flexShrink={0}>
        <text width={2} fg={theme.hue.accent[500]}>│</text>
        {editedText(before.tokens, after.tokens)}
      </box>
    }
    if (before.type === "list" && after.type === "list" && before.ordered === after.ordered) {
      return <box flexShrink={0}>
        <For each={compareItems(before as Tokens.List, after as Tokens.List)}>{item => {
          if (!item.before || !item.after || item.before.tokens.length !== 1 || item.after.tokens.length !== 1 ||
              item.before.task || item.after.task) {
            return <>{item.before && changed(item) && markdown(item.before, "removed")}
              {item.after && markdown(item.after, changed(item) ? "added" : undefined)}</>
          }
          const prefix = item.after.raw.match(/^\s*\d+[.)]/)?.[0] ?? "•"
          return <box flexDirection="row" paddingLeft={2}>
            <text fg={theme.markdown.listItem}>{prefix} </text>
            {editedText(item.before.tokens, item.after.tokens)}
          </box>
        }}</For>
      </box>
    }
    return <>{markdown(before, "removed")}{markdown(after, "added")}</>
  }

  function section(group: Section) {
    const [open, setOpen] = createSignal(false)
    return <box flexShrink={0} gap={1}>
      <Show when={group.hidden && !expanded()}>
        <text selectable={false} fg={theme.text.muted} onMouseUp={event => {
          if (event.button === MouseButton.LEFT && !event.isDragging) setOpen(!open())
        }}>{open() ? "▾" : "▸"} {group.blocks.length} unchanged {group.blocks.length === 1 ? "block" : "blocks"}</text>
      </Show>
      <Show when={!group.hidden || expanded() || open()}>
        <For each={group.blocks}>{render}</For>
      </Show>
    </box>
  }

  context.keymap.layer(() => ({
    priority: 100,
    commands: [
      { bind: "up", run: () => scroll.scrollBy(-1) },
      { bind: "down", run: () => scroll.scrollBy(1) },
      { bind: "pageup", run: () => scroll.scrollBy(-1, "viewport") },
      { bind: "pagedown", run: () => scroll.scrollBy(1, "viewport") },
      { bind: "c", run: () => {
        if (raw()) return
        setExpanded(!expanded())
        scroll.scrollTop = 0
      } },
      { bind: "d", run: () => {
        setRaw(!raw())
        scroll.scrollTop = 0
      } },
      { bind: "q", run: props.close },
      { bind: "escape", run: props.close },
    ],
  }))

  return <box width="100%" height="100%" paddingX={2} backgroundColor={theme.background.base}>
    <box height={2} flexDirection="row" border={["bottom"]} borderColor={theme.border.base}>
      <text flexGrow={1} minWidth={0} truncate fg={theme.text.base}>{props.title}</text>
      <text fg={theme.text.muted}>{count} changed {count === 1 ? "block" : "blocks"}</text>
    </box>
    <scrollbox ref={scroll} focusable={false} flexGrow={1} minHeight={0} scrollX={false}>
      <Show when={!raw() && count} fallback={
        <Show when={raw() && patch} fallback={
          <text fg={theme.text.base} flexShrink={0}>{patch ? "No visible Markdown changes. Press d for the raw patch." : "No changes"}</text>
        }>
          <text flexShrink={0} ref={text => { text.content = rawPatch(theme, patch) }} />
        </Show>
      }>
        <box flexShrink={0} gap={1} paddingY={1}>
          <For each={sections}>{section}</For>
        </box>
      </Show>
    </scrollbox>
    <box border={["top"]} borderColor={theme.border.base} flexShrink={0}>
      <text fg={theme.text.muted}>↑/↓ scroll   PgUp/PgDn page   {raw() ? "" : expanded() ? "c collapse   " : "c expand all   "}d {raw() ? "formatted" : "raw"}   q/Esc close</text>
    </box>
  </box>
}
