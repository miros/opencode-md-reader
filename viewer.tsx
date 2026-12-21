import type { Plugin } from "@opencode/plugin/tui"
import { generateSyntax } from "@opencode/theme/tui"
import { TextRenderable, type MarkdownRenderable, type MouseEvent, type ScrollBoxRenderable } from "@opentui/core"
import GithubSlugger from "github-slugger"
import { createEffect, createSignal, on, onCleanup, onMount } from "solid-js"
import { readMarkdown, type Document } from "./files"
import { openExternal, openWithDefaultApp, resolveLink } from "./navigation"

function findHeading(markdown: MarkdownRenderable, anchor: string) {
  const slugger = new GithubSlugger()
  for (const { kind, renderable } of markdown.blocks) {
    if (kind !== "heading" || !(renderable instanceof TextRenderable)) continue
    const { chunks } = renderable.content
    let label = ""
    for (let start = 0; start < chunks.length;) {
      const href = chunks[start].link?.url
      if (!href) {
        label += chunks[start++].text
        continue
      }
      while (chunks[start]?.link?.url === href) label += chunks[start++].text
      // OpenTUI draws the destination after the label as a separate link.
      if (chunks[start]?.text === " " && chunks[start + 1]?.text === "(" && chunks[start + 1]?.link?.url === href) {
        start++
        while (chunks[start]?.link?.url === href) start++
      }
    }
    if (slugger.slug(label) === anchor) return renderable
  }
}

export function Viewer(props: { context: Plugin.Context; initial: Document; anchor?: string; close: () => void }) {
  const { context, initial } = props
  const { renderer, theme } = context
  const syntax = generateSyntax(theme, renderer.nativeScene)
  const [settings, saveSettings] = context.storage.store("settings", { initial: { width: 80 } })
  const width = () => settings.width === 100 ? 100 : 80
  const [path, setPath] = createSignal(initial.path)
  const [percent, setPercent] = createSignal(0)
  let scroll!: ScrollBoxRenderable
  let markdown!: MarkdownRenderable
  let busy = false
  let disposed = false

  function toggleWidth() {
    return saveSettings(draft => {
      draft.width = draft.width === 100 ? 80 : 100
    }).catch(() => {
      if (!disposed) context.ui.toast.show({ variant: "error", message: "Could not save Markdown width" })
    })
  }

  createEffect(on(width, () => {
    if (!scroll.scrollTop) return
    const top = scroll.viewport.y
    for (const { renderable } of markdown.blocks) {
      if (!renderable || renderable.y + renderable.height <= top) continue
      if (renderable.y >= top) {
        scroll.afterLayout(scroll.anchor(renderable))
        break
      }
      if (!(renderable instanceof TextRenderable)) continue
      // When the viewport starts inside a paragraph, keep its first visible text after rewrapping.
      const row = top - renderable.y
      const before = renderable.lineInfo
      scroll.afterLayout(() => {
        if (renderable.isDestroyed) return
        const after = renderable.lineInfo
        const line = after.lineStartCols.findLastIndex((column, i) =>
          after.lineSources[i] === before.lineSources[row] && column <= before.lineStartCols[row])
        if (line >= 0) scroll.scrollTop += renderable.y + line - scroll.viewport.y
      })
      break
    }
  }, { defer: true }))

  function updatePercent() {
    const range = scroll.scrollHeight - scroll.viewport.height
    setPercent(range > 0 ? Math.round(scroll.scrollTop / range * 100) : 100)
  }

  onMount(() => {
    markdown.content = initial.content
    const anchor = props.anchor
    if (anchor) void run(() => show({ path: initial.path, anchor }))
    scroll.verticalScrollBar.on("change", updatePercent)
    scroll.viewport.on("resize", updatePercent)
    scroll.content.on("resize", updatePercent)
    scroll.afterLayout(updatePercent)
  })
  onCleanup(() => {
    disposed = true
    void renderer.idle().then(() => syntax.destroy())
  })

  async function run(action: () => Promise<void>) {
    if (busy) return
    busy = true
    try {
      await action()
    } catch (error) {
      if (!disposed) context.ui.toast.show({ variant: "error", message: error instanceof Error ? error.message : String(error) })
    } finally {
      busy = false
    }
  }

  async function show(target: { path: string; anchor: string }) {
    const previous = markdown.content
    const doc = target.path !== path() ? await readMarkdown(target.path) : undefined
    if (disposed) return
    if (doc) markdown.content = doc.content
    const heading = target.anchor && findHeading(markdown, target.anchor)
    if (target.anchor && !heading) {
      if (doc) markdown.content = previous
      throw new Error(`Heading not found: #${target.anchor}`)
    }
    setPath(target.path)
    scroll.afterLayout(() => {
      if (heading) scroll.scrollChildIntoView(heading, { align: "start" })
      else scroll.scrollTop = 0
    })
  }

  function click(event: MouseEvent) {
    const selection = renderer.getSelection()
    if (!event.isDragging || !selection?.isStart || selection.behavior !== "cell") return
    if (event.modifiers.ctrl || event.modifiers.alt || event.modifiers.shift) return
    const url = markdown.targetAt(event.x, event.y) ?? renderer.getLinkAt(event.x, event.y)
    if (!url) return
    event.stopPropagation()
    void run(async () => {
      const link = resolveLink(path(), url)
      if (link.kind === "markdown") await show(link)
      else await openExternal(link)
    })
  }

  async function openCurrentFile() {
    await openWithDefaultApp(path())
    if (!disposed) props.close()
  }

  context.keymap.layer(() => ({
    priority: 100,
    commands: [
      { bind: "up", run: () => scroll.scrollBy(-1) },
      { bind: "down", run: () => scroll.scrollBy(1) },
      { bind: "pageup", run: () => scroll.scrollBy(-1, "viewport") },
      { bind: "pagedown", run: () => scroll.scrollBy(1, "viewport") },
      { bind: "/", run: toggleWidth },
      { bind: "o", run: () => run(openCurrentFile) },
      { bind: "q", run: props.close },
      { bind: "escape", run: props.close },
    ],
  }))

  return <box width={`${width()}%`} alignSelf="center" height="100%" paddingX={2} backgroundColor={theme.background.base}>
    <box flexDirection="row" height={2} border={["bottom"]} borderColor={theme.border.base}>
      <text flexGrow={1} truncate fg={theme.text.base}>{context.ui.format.path(path())}</text>
    </box>
    <scrollbox ref={scroll} focusable={false} flexGrow={1} minHeight={0} scrollX={false} scrollbarOptions={{ visible: false }}>
      <markdown
        ref={markdown}
        syntaxStyle={syntax}
        inlineHook={spans => spans.map(span => span.link ? { ...span, target: span.link.url } : span)}
        onMouseUp={click}
        tableOptions={{ style: "grid", cellPaddingX: 1, borderColor: theme.border.base }}
        conceal
        fg={theme.markdown.text}
        bg={theme.background.base}
        flexShrink={0}
      />
    </scrollbox>
    <box flexDirection="row" flexWrap="wrap" columnGap={3} flexShrink={0} border={["top"]} borderColor={theme.border.base}>
      <text fg={theme.text.muted}>↑/↓ scroll</text>
      <text fg={theme.text.muted}>PgUp/PgDn page</text>
      <text fg={theme.text.muted}>/ width ({width()}%)</text>
      <text fg={theme.text.muted}>o open</text>
      <text fg={theme.text.muted}>q/Esc close</text>
      <box flexGrow={1} minWidth={4} alignItems="flex-end">
        <text fg={theme.text.muted}>{percent()}%</text>
      </box>
    </box>
  </box>
}
