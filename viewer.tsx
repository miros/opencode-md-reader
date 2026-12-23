import type { Plugin } from "@opencode/plugin/tui"
import { generateSyntax } from "@opencode/theme/tui"
import { MouseButton, TextRenderable, type MarkdownRenderable, type MouseEvent, type ScrollBoxRenderable } from "@opentui/core"
import GithubSlugger from "github-slugger"
import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js"
import { dirname } from "node:path"
import { readComparison } from "./diff"
import { DiffViewer } from "./diff-viewer"
import { readMarkdown, type Document } from "./files"
import { openExternal, openWithDefaultApp, resolveLink } from "./navigation"

function* headings(markdown: MarkdownRenderable) {
  for (const [index, { kind, renderable }] of markdown.blocks.entries()) {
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
    yield { index, label, renderable }
  }
}

function findHeading(markdown: MarkdownRenderable, anchor: string) {
  const slugger = new GithubSlugger()
  for (const { label, renderable } of headings(markdown)) {
    if (slugger.slug(label) === anchor) return renderable
  }
}

type Section = { title: string; renderable: TextRenderable }

function Contents(props: {
  theme: Plugin.Context["theme"]
  sections: Section[]
  current: number
  close: (section?: Section) => void
}) {
  const { theme } = props
  const [query, setQuery] = createSignal("")
  const [selected, setSelected] = createSignal(props.current)
  const matches = createMemo(() => {
    const text = query().trim().toLowerCase()
    return props.sections.filter(section => section.title.toLowerCase().includes(text))
  })
  let list!: ScrollBoxRenderable

  function reveal() {
    const row = selected()
    if (row < list.scrollTop) list.scrollTop = row
    else if (row >= list.scrollTop + list.viewport.height) list.scrollTop = row - list.viewport.height + 1
  }
  onMount(() => {
    list.viewport.on("resize", reveal)
    list.afterLayout(reveal)
  })

  return <box position="absolute" width="100%" height="100%">
    <box flexGrow={1} border borderStyle="rounded" borderColor={theme.hue.accent[500]}
      title=" Table of Contents " backgroundColor={theme.background.base} paddingX={1}>
      <input focused placeholder="Search headings" textColor={theme.text.base}
        onInput={value => {
          setQuery(value)
          setSelected(0)
          list.scrollTop = 0
        }}
        onSubmit={() => {
          const section = matches()[selected()]
          if (section) props.close(section)
        }}
        onKeyDown={key => {
          if (key.name === "escape") {
            key.preventDefault()
            props.close()
            return
          }
          const page = list.viewport.height
          const delta = { up: -1, down: 1, pageup: -page, pagedown: page }[key.name]
          if (!delta) return
          key.preventDefault()
          setSelected(Math.max(0, Math.min(matches().length - 1, selected() + delta)))
          reveal()
        }}
      />
      <scrollbox ref={list} marginTop={1} flexGrow={1} minHeight={0} scrollX={false} focusable={false}>
        <For each={matches()} fallback={<text fg={theme.text.muted}>No matching headings</text>}>
          {(section, i) => <text height={1} flexShrink={0} truncate selectable={false}
            fg={selected() === i() ? theme.hue.accent[500] : theme.text.base}
            onMouseOver={() => setSelected(i())}
            onMouseUp={event => {
              if (event.button === MouseButton.LEFT && !event.isDragging) props.close(section)
            }}>
            {`${selected() === i() ? "▸ " : "  "}${section.title}`}
          </text>}
        </For>
      </scrollbox>
      <text height={1} truncate fg={theme.text.muted}>↑/↓ navigate   Enter jump   Esc close</text>
    </box>
  </box>
}

export function Viewer(props: { context: Plugin.Context; initial: Document; anchor?: string; close: () => void }) {
  const { context, initial } = props
  const { renderer, theme } = context
  const syntax = generateSyntax(theme, renderer.nativeScene)
  const [settings, saveSettings] = context.storage.store("settings", { initial: { width: 80 } })
  const width = () => settings.width === 100 ? 100 : 80
  const [path, setPath] = createSignal(initial.path)
  const [percent, setPercent] = createSignal(0)
  const [contents, setContents] = createSignal<{ sections: Section[]; current: number }>()
  const [changed, setChanged] = createSignal(false)
  const [comparison, setComparison] = createSignal<{ title: string } & Awaited<ReturnType<typeof readComparison>>>()
  let scroll!: ScrollBoxRenderable
  let markdown!: MarkdownRenderable
  const levels = new Map<number, number>()
  let busy = false
  let disposed = false

  const compareWithHead = (file: string) => readComparison(dirname(file), `git\n${file}`)

  createEffect(on(path, async file => {
    setChanged(false)
    // Untracked files and files outside Git have nothing to compare.
    const result = await compareWithHead(file).catch(() => undefined)
    if (!disposed && path() === file) setChanged(Boolean(result?.patch))
  }))

  async function showDiff() {
    const file = path()
    const result = await compareWithHead(file)
    if (disposed) return
    if (!result.patch) {
      setChanged(false)
      context.ui.toast.show({ variant: "info", message: "No changes" })
      return
    }
    setComparison({ title: `${context.ui.format.path(file)} (HEAD → working tree)`, ...result })
  }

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

  function showContents() {
    if (busy || contents()) return
    const sections = [...headings(markdown)].map(({ index, label, renderable }) => ({
      title: "  ".repeat((levels.get(index) ?? 1) - 1) + (label || "Untitled"),
      renderable,
    }))
    if (!sections.length) {
      context.ui.toast.show({ variant: "info", message: "No headings in this file" })
      return
    }
    const current = sections.findLastIndex(item => item.renderable.y <= scroll.viewport.y)
    setContents({ sections, current: Math.max(0, current) })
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
    enabled: () => !contents() && !comparison(),
    commands: [
      { bind: "up", run: () => scroll.scrollBy(-1) },
      { bind: "down", run: () => scroll.scrollBy(1) },
      { bind: "pageup", run: () => scroll.scrollBy(-1, "viewport") },
      { bind: "pagedown", run: () => scroll.scrollBy(1, "viewport") },
      { bind: "/", run: toggleWidth },
      { bind: "t", run: showContents },
      { bind: "d", enabled: changed, run: () => run(showDiff) },
      { bind: "o", run: () => run(openCurrentFile) },
      { bind: "q", run: props.close },
      { bind: "escape", run: props.close },
    ],
  }))

  return <box width="100%" height="100%">
    <box width={`${width()}%`} alignSelf="center" height="100%" paddingX={2} backgroundColor={theme.background.base}>
      <box flexDirection="row" height={2} border={["bottom"]} borderColor={theme.border.base}>
        <text flexGrow={1} minWidth={0} truncate fg={theme.text.base}>{context.ui.format.path(path())}</text>
      </box>
      <box flexGrow={1} flexBasis={0} minHeight={0}>
        <scrollbox ref={scroll} focusable={false} flexGrow={1} minHeight={0} scrollX={false} scrollbarOptions={{ visible: false }}>
          <markdown
            ref={markdown}
            syntaxStyle={syntax}
            renderBlock={block => {
              if (block.level) levels.set(block.index, block.level)
              return undefined
            }}
            inlineHook={spans => spans.map(span => span.link ? { ...span, target: span.link.url } : span)}
            onMouseUp={click}
            tableOptions={{ style: "grid", cellPaddingX: 1, borderColor: theme.border.base }}
            conceal
            fg={theme.markdown.text}
            bg={theme.background.base}
            flexShrink={0}
          />
        </scrollbox>
        <Show when={contents()} keyed>
          {state => <Contents theme={theme} {...state} close={section => {
            setContents(undefined)
            if (section) scroll.scrollChildIntoView(section.renderable, { align: "start" })
          }} />}
        </Show>
      </box>
      <box flexDirection="row" flexWrap="wrap" columnGap={3} flexShrink={0} border={["top"]} borderColor={theme.border.base}>
        <text fg={theme.text.muted}>↑/↓ scroll</text>
        <text fg={theme.text.muted}>PgUp/PgDn page</text>
        <text fg={theme.text.muted}>/ width ({width()}%)</text>
        <text fg={theme.text.muted}>t contents</text>
        <Show when={changed()}><text fg={theme.text.muted}>d diff</text></Show>
        <text fg={theme.text.muted}>o open</text>
        <text fg={theme.text.muted}>q/Esc close</text>
        <box flexGrow={1} minWidth={4} alignItems="flex-end">
          <text fg={theme.text.muted}>{percent()}%</text>
        </box>
      </box>
    </box>
    <Show when={comparison()} keyed>
      {result => <box position="absolute" left={0} top={0} width="100%" height="100%">
        <DiffViewer context={context} {...result} close={() => setComparison(undefined)} />
      </box>}
    </Show>
  </box>

}
