import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { Plugin } from "@opencode/plugin/tui"
import type { Destination, KeymapCommand, KeymapLayer, Page, Route } from "@opencode/plugin/tui/context"
import { createMarkdownCodeBlockRenderer, MarkdownRenderable, type MarkdownCodeBlockRenderer, RGBA, SyntaxStyle } from "@opentui/core"
import { testRender, useRenderer } from "@opentui/solid"
import { getOwner, onCleanup } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { exec } from "./files"
import * as navigation from "./navigation"
import plugin from "./tui"

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose()
})

// OpenTUI's wait helpers stop when no render is scheduled, even if file or process work is pending.
async function until(condition: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 3000
  while (!await condition()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for condition")
    await Bun.sleep(5)
  }
}

const base = RGBA.fromInts(224, 224, 224)
const colors = new Proxy({}, { get: () => base })
const diffText = {
  added: RGBA.fromInts(0, 200, 0), removed: RGBA.fromInts(200, 0, 0),
  hunkHeader: RGBA.fromInts(0, 0, 200), context: RGBA.fromInts(150, 150, 150),
}
const diffBackground = { added: RGBA.fromInts(0, 50, 0), removed: RGBA.fromInts(50, 0, 0) }
const theme = {
  syntax: colors, markdown: colors, border: colors, background: { base: RGBA.fromInts(20, 20, 20) },
  text: { base, muted: base, feedback: { warning: colors, error: colors, info: colors, success: colors } },
  hue: { accent: colors }, categorical: [colors], diff: { text: diffText, background: diffBackground },
}

async function setup(content: string, route: Route = { type: "home" }) {
  const directory = await mkdtemp(join(await realpath(tmpdir()), "md-viewer-"))
  cleanup.push(() => rm(directory, { recursive: true }))
  const write = (file: string, text: string) => writeFile(join(directory, file), text)
  await write("my file.md", content)
  let page!: Page
  let destination: Destination = route
  const layers: KeymapLayer[] = []
  const blocks = new Map<string, MarkdownCodeBlockRenderer>()
  const select = mock(async (_options: { options: { value: string; footer?: string }[] }) => "my file.md")
  const toast = mock((_input: { message: string }) => {})
  const saved = new Map<string, { width: number }>()
  const context = {
    theme, location: { directory },
    markdown: {
      registerCodeBlockRenderer(language: string, render: MarkdownCodeBlockRenderer) {
        blocks.set(language, render)
        return () => blocks.delete(language)
      },
    },
    storage: {
      store(key: string, { initial }: { initial: { width: number } }) {
        const [settings, setSettings] = createStore(saved.get(key) ?? initial)
        return [settings, async (update: (draft: typeof initial) => void) => {
          setSettings(produce(update))
          saved.set(key, { ...settings })
        }]
      },
    },
    data: { session: { get: () => ({ location: { directory } }) } },
    keymap: { layer: (factory: () => KeymapLayer) => {
      const layer = factory()
      layers.push(layer)
      if (getOwner()) onCleanup(() => layers.splice(layers.indexOf(layer), 1))
    } },
    ui: {
      format: { path: (path: string) => path.slice(directory.length + 1) },
      toast: { show: toast },
      dialog: { select },
      router: {
        register: (value: Page) => { page = value },
        current: () => destination,
        navigate: (next: Destination) => { destination = next },
      },
    },
  } as unknown as Plugin.Context
  await plugin.setup(context)

  async function open(input?: string) {
    await layers.flatMap(layer => layer.commands ?? []).find(c => c.slash?.name === "md" && c.slash.arguments)!.run(input)
    return renderViewer()
  }
  async function renderViewer() {
    if (destination.type !== "plugin") throw new Error("Viewer did not open")
    const data = destination.data
    const firstLayer = layers.length
    const view = await testRender(() => {
      Object.assign(context, { renderer: useRenderer() })
      return page.render({ data })
    }, { width: 150, height: 15, kittyKeyboard: true })
    cleanup.push(() => view.dispose())
    await view.renderOnce()
    const enabled = (item: KeymapLayer | KeymapCommand) =>
      typeof item.enabled === "function" ? item.enabled() : item.enabled !== false
    const activeCommands = () => layers.slice(firstLayer).filter(enabled)
      .flatMap(layer => layer.commands ?? []).filter(enabled)
    const bindings = () => activeCommands().flatMap(c => c.bind ? c.bind.split(",") : [])
    async function key(bind: string) {
      const command = activeCommands().find(c => c.bind === bind)
      if (!command) throw new Error(`Missing binding: ${bind}`)
      await command.run()
      await view.renderOnce()
      return view.captureCharFrame()
    }
    async function click(label: string) {
      const rows = view.captureCharFrame().split("\n")
      const y = rows.findIndex(row => row.includes(label))
      if (y < 0) throw new Error(`Missing link: ${label}`)
      await view.mockMouse.click(rows[y].indexOf(label), y)
    }
    function style(text: string) {
      const span = view.captureSpans().lines.flatMap(line => line.spans).find(span => span.text.includes(text))
      if (!span) throw new Error(`Missing text: ${text}`)
      return { fg: span.fg.toInts(), bg: span.bg.toInts() }
    }
    async function waitForFrame(matches: (frame: string) => boolean) {
      let frame = ""
      await until(async () => {
        await view.renderOnce()
        frame = view.captureCharFrame()
        return matches(frame)
      })
      return frame
    }
    return { ...view, bindings, key, click, style, waitForFrame }
  }
  async function message(target: string, language = "md-view") {
    const chat = await testRender(() => null, { width: 80, height: 10 })
    const { renderer } = chat
    Object.assign(context, { renderer })
    const syntaxStyle = SyntaxStyle.create(renderer.nativeScene)
    cleanup.push(async () => {
      await chat.dispose()
      syntaxStyle.destroy()
    })
    renderer.root.add(new MarkdownRenderable(renderer, {
      syntaxStyle,
      content: `\`\`\`${language}\n${target}\n\`\`\``,
      renderBlock: createMarkdownCodeBlockRenderer(blocks),
    }))
    await chat.renderOnce()
    return chat
  }
  return { directory, write, open, message, renderViewer, select, toast, current: () => destination }
}

test("opens a local file and returns to the session without submitting a prompt", async () => {
  const route = { type: "session", sessionID: "test" } as const
  const app = await setup("# Hello **world**", route)
  const view = await app.open('"my file.md"')
  expect(view.captureCharFrame()).toContain("Hello world")
  await view.key("escape")
  expect(app.current()).toEqual(route)
})

test("q closes the viewer and returns to the session", async () => {
  const route = { type: "session", sessionID: "test" } as const
  const app = await setup("Document", route)
  const view = await app.open("my file.md")
  await view.key("q")
  expect(app.current()).toEqual(route)
})

test("opens an @ file mention with spaces without showing the picker or submitting a prompt", async () => {
  const app = await setup("# Selected document")
  const view = await app.open("@my file.md ")
  expect(view.captureCharFrame()).toContain("Selected document")
  expect(app.select).not.toHaveBeenCalled()
})

test("preserves a leading @ in the selected filename", async () => {
  const app = await setup("Other document")
  await app.write("@notes.md", "Selected notes")
  const view = await app.open("@@notes.md")
  expect(view.captureCharFrame()).toContain("Selected notes")
})

test("opens the selected document from the home screen picker", async () => {
  const app = await setup("Selected document")
  const view = await app.open()
  expect(app.select).toHaveBeenCalledTimes(1)
  expect(view.captureCharFrame()).toContain("Selected document")
  await view.key("escape")
  expect(app.current()).toEqual({ type: "home" })
})

const filler = Array.from({ length: 25 }, (_, i) => `paragraph ${i}`).join("\n\n")

test("clicking View opens the heading and q returns to chat", async () => {
  const route = { type: "session", sessionID: "test" } as const
  const app = await setup(`${filler}\n\n## Next step\n\nDestination\n\n${filler}`, route)
  const chat = await app.message("my file.md#next-step")
  expect(chat.captureCharFrame()).toContain("[📖 View] my file.md#next-step")
  await chat.mockMouse.click(5, 0)
  await until(() => app.current().type === "plugin")
  const view = await app.renderViewer()
  await view.waitForFrame(frame => frame.includes("Destination"))
  await view.key("q")
  expect(app.current()).toEqual(route)
})

test("Diff compares files on click, formats Markdown and shows the original patch on d", async () => {
  const route = { type: "session", sessionID: "test" } as const
  const app = await setup("# Before **one**\n", route)
  const chat = await app.message("file\nmy file.md\nnew.md", "md-diff")
  expect(chat.captureCharFrame()).toContain("[📖 Diff] my file.md → new.md")
  expect(app.toast).not.toHaveBeenCalled()
  await app.write("new.md", "# After **two**\n")
  await chat.mockMouse.click(5, 0)
  await until(() => app.current().type === "plugin")
  const view = await app.renderViewer()
  const rendered = view.captureCharFrame()
  expect(rendered).toContain("Before one")
  expect(rendered).toContain("After two")
  const raw = await view.key("d")
  expect(raw).toContain("-# Before **one**")
  expect(raw).toContain("+# After **two**")
  expect(view.style("-# Before")).toEqual({ fg: diffText.removed.toInts(), bg: diffBackground.removed.toInts() })
  expect(view.style("+# After")).toEqual({ fg: diffText.added.toInts(), bg: diffBackground.added.toInts() })
  expect(view.style("@@").fg).toEqual(diffText.hunkHeader.toInts())
  expect(await view.key("d")).toContain("After two")
  await view.key("q")
  expect(app.current()).toEqual(route)
})

test("Raw patch colours removed lines that look like file headers", async () => {
  const app = await setup("Intro\n\n-- signature\n")
  await app.write("new.md", "Intro\n\n++ signature\n")
  const chat = await app.message("file\nmy file.md\nnew.md", "md-diff")
  await chat.mockMouse.click(5, 0)
  await until(() => app.current().type === "plugin")
  const view = await app.renderViewer()
  await view.key("d")
  expect(view.style("--- ").fg).toEqual(base.toInts())
  expect(view.style("+++ ").fg).toEqual(base.toInts())
  expect(view.style(" Intro").fg).toEqual(diffText.context.toInts())
  expect(view.style("--- signature").fg).toEqual(diffText.removed.toInts())
  expect(view.style("+++ signature").fg).toEqual(diffText.added.toInts())
})

test("formatted comparisons keep one table grid and show edited words in context", async () => {
  const table = "| Property | Meaning |\n|---|---|\n| `id` | A stable identifier |\n"
  const app = await setup(table + "| `offset` | Last record |\n\nUse the **old** value.")
  await app.write("new.md", table + "| `replay` | Replay state |\n| `offset` | Next record |\n\nUse the **new** value.")
  const chat = await app.message("file\nmy file.md\nnew.md", "md-diff")
  await chat.mockMouse.click(5, 0)
  await until(() => app.current().type === "plugin")
  const view = await app.renderViewer()
  view.resize(90, 30)
  await view.renderOnce()
  const frame = view.captureCharFrame()
  expect(frame).toContain("┌")
  expect(frame.match(/Property/g)).toHaveLength(1)
  expect(frame).toContain("+ replay")
  expect(frame).toContain("Last Next record")
  expect(frame).toContain("Use the old new value.")
  expect(frame).not.toContain("@@")
  expect(await view.key("d")).toContain("| `offset` | Next record |")
  expect(await view.key("d")).toContain("Last Next record")
  view.resize(54, 35)
  await view.renderOnce()
  expect(view.captureCharFrame()).toContain("Last Next record")
  expect(view.captureCharFrame()).toContain("Use the old new value.")
})

test("unchanged sections expand and collapse without hiding the changed heading", async () => {
  const app = await setup(`${filler}\n\n## Policy\n\nKeep one copy.`)
  await app.write("new.md", `${filler}\n\n## Policy\n\nKeep two copies.`)
  const chat = await app.message("file\nmy file.md\nnew.md", "md-diff")
  await chat.mockMouse.click(5, 0)
  await until(() => app.current().type === "plugin")
  const view = await app.renderViewer()
  expect(view.captureCharFrame()).toContain("Policy")
  expect(view.captureCharFrame()).not.toContain("paragraph 0")
  expect(await view.key("c")).toContain("paragraph 0")
  expect(await view.key("c")).toContain("Policy")
})

test("Git references display both revisions and reject shell expressions", async () => {
  const app = await setup("Document")
  const chat = await app.message("git\nmy file.md\nmain\nHEAD", "md-diff")
  expect(chat.captureCharFrame()).toContain("[📖 Diff] my file.md (main → HEAD)")
  const invalid = await app.message("file\nmy file.md\n<(echo test)", "md-diff")
  expect(invalid.captureCharFrame()).not.toContain("[📖 Diff]")
})

test("the path and heading are selectable without opening the viewer", async () => {
  const app = await setup("## Next step")
  const target = "my file.md#next-step"
  const chat = await app.message(target)
  const start = chat.captureCharFrame().indexOf(target)
  await chat.mockMouse.click(start, 0)
  await chat.mockMouse.click(start + target.indexOf("#"), 0)
  await chat.mockMouse.drag(start, 0, start + target.length, 0)
  await chat.renderOnce()
  expect(chat.renderer.getSelection()?.getSelectedText()).toBe(target)
  expect(app.current()).toEqual({ type: "home" })
})

test("md-view leaves external URLs as code", async () => {
  const app = await setup("Document")
  const chat = await app.message("https://example.com/file.md")
  expect(chat.captureCharFrame()).toContain("https://example.com/file.md")
  expect(chat.captureCharFrame()).not.toContain("📖")
})

test("md-view reports missing files only after a click and stays in chat", async () => {
  const route = { type: "session", sessionID: "test" } as const
  const app = await setup("Document", route)
  const chat = await app.message("missing.md")
  expect(app.toast).not.toHaveBeenCalled()
  await chat.mockMouse.click(8, 0)
  await until(() => app.toast.mock.calls.length > 0)
  expect(app.toast.mock.calls[0]?.[0].message).toContain("missing.md")
  expect(app.current()).toEqual(route)
})

test("md-view shows the document from the top when the heading is missing", async () => {
  const app = await setup("# Introduction")
  const chat = await app.message("my file.md#absent")
  await chat.mockMouse.click(2, 0)
  await until(() => app.current().type === "plugin")
  const view = await app.renderViewer()
  expect(view.captureCharFrame()).toContain("Introduction")
  expect(app.toast.mock.calls[0]?.[0].message).toContain("#absent")
})

test("o opens the current linked file in the default app and returns to the session", async () => {
  using open = spyOn(navigation, "openWithDefaultApp").mockResolvedValue(undefined)
  const route = { type: "session", sessionID: "test" } as const
  const app = await setup("[Read](other%20file.md)", route)
  await app.write("other file.md", "Linked document")
  const view = await app.open("my file.md")
  await view.click("Read")
  await view.waitForFrame(frame => frame.includes("Linked document"))
  await view.key("o")
  expect(open).toHaveBeenCalledWith(join(app.directory, "other file.md"))
  expect(app.current()).toEqual(route)
})

test("keeps the viewer open when the default app fails to open the file", async () => {
  using open = spyOn(navigation, "openWithDefaultApp").mockRejectedValue(new Error("Open failed"))
  const app = await setup("Document")
  const view = await app.open("my file.md")
  await view.key("o")
  expect(open).toHaveBeenCalledWith(join(app.directory, "my file.md"))
  expect(app.current().type).toBe("plugin")
  expect(app.toast.mock.calls[0]?.[0].message).toBe("Open failed")
})

test("t opens searchable contents in heading order", async () => {
  const app = await setup("# Intro\n\n## [Setup](other.md)\n\n### Setup tips\n\n```\n# Example\n```")
  const view = await app.open("my file.md")
  await view.key("t")
  expect(view.captureCharFrame()).toMatch(/▸ Intro.*\n.*    Setup .*\n.*      Setup tips/)
  await view.mockInput.typeText("SETup")
  await view.renderOnce()
  expect(view.captureCharFrame()).toContain("▸   Setup")
  expect(view.captureCharFrame()).not.toContain("Intro")
  await view.mockInput.typeText("xyz")
  await view.renderOnce()
  expect(view.captureCharFrame()).toContain("No matching headings")
})

test("contents fills the reading area at both widths and leaves a row below search", async () => {
  const app = await setup("# Intro")
  const view = await app.open("my file.md")
  for (const width of [80, 100]) {
    if (width === 100) await view.key("/")
    await view.key("t")
    for (const [cols, height] of [[150, 30], [80, 20]]) {
      view.resize(cols, height)
      await view.renderOnce()
      const rows = view.captureCharFrame().split("\n")
      const inset = (100 - width) * cols / 200 + 2
      expect(rows[2].indexOf("╭")).toBe(inset)
      expect(rows[2].indexOf("╮")).toBe(cols - inset - 1)
      expect(rows[3]).toContain("Search headings")
      expect(rows[4].trim()).toMatch(/^│ +│$/)
      expect(rows[5]).toContain("▸ Intro")
      const footer = rows.findLastIndex(row => row.includes("───"))
      expect(rows[footer - 1].indexOf("╰")).toBe(inset)
    }
    view.mockInput.pressEscape()
    await view.waitForFrame(frame => !frame.includes("Table of Contents"))
  }
})

test("hovering a heading moves the contents selection and Enter opens it", async () => {
  const app = await setup(`# Intro\n\n${filler}\n\n# Details\n\n${filler}`)
  const view = await app.open("my file.md")
  const rows = (await view.key("t")).split("\n")
  const y = rows.findIndex(row => row.includes("Details"))
  await view.mockMouse.moveTo(rows[y].indexOf("Details"), y)
  const frame = await view.waitForFrame(frame => frame.includes("▸ Details"))
  expect(frame).not.toContain("▸ Intro")
  view.mockInput.pressEnter()
  const document = await view.waitForFrame(frame => !frame.includes("Table of Contents"))
  expect(document.split("\n")[2]).toContain("Details")
})

test("scrolling contents and clicking a heading jumps to its section", async () => {
  const app = await setup(Array.from({ length: 30 }, (_, i) => `# Topic ${i}\n\n${filler}`).join("\n\n"))
  const view = await app.open("my file.md")
  await view.key("t")
  await view.mockMouse.scroll(75, 5, "down")
  await view.waitForFrame(frame => !frame.includes("▸ Topic 0"))
  await view.click("Topic 6")
  await view.renderOnce()
  expect(view.captureCharFrame().split("\n")[2]).toContain("Topic 6")
  expect(view.captureCharFrame()).not.toContain("Table of Contents")
})

test("contents jumps to the selected duplicate and remembers the visible section on dismissal", async () => {
  const app = await setup(`# Step\n\n${filler}\n\n# Step\n\nDestination\n\n${filler}`)
  const view = await app.open("my file.md")
  await view.key("t")
  view.mockInput.pressArrow("down")
  view.mockInput.pressEnter()
  await view.waitForFrame(frame => frame.includes("Destination"))
  await view.key("down")
  const before = view.captureCharFrame()
  expect(await view.key("t")).toMatch(/  Step.*\n.*▸ Step/)
  view.mockInput.pressEscape()
  expect(await view.waitForFrame(frame => !frame.includes("Table of Contents"))).toBe(before)
  expect(app.current().type).toBe("plugin")
})

test("contents lists headings from the linked document", async () => {
  const app = await setup("# Original\n\n[Open](other.md)")
  await app.write("other.md", "## Linked")
  const view = await app.open("my file.md")
  await view.click("Open")
  await view.waitForFrame(frame => frame.includes("Linked"))
  expect(await view.key("t")).toContain("▸   Linked")
})

test("contents reports documents without headings", async () => {
  const app = await setup("Just text")
  const view = await app.open("my file.md")
  await view.key("t")
  expect(view.captureCharFrame()).not.toContain("Table of Contents")
  expect(app.toast.mock.calls[0][0].message).toContain("No headings")
})

test("shows viewer shortcuts in the footer", async () => {
  const app = await setup("[Open](other.md)")
  const view = await app.open("my file.md")
  expect(view.bindings().sort()).toEqual(["/", "down", "escape", "o", "pagedown", "pageup", "q", "t", "up"])
  expect(view.captureCharFrame().trim().split("\n").at(-1)).toContain("↑/↓ scroll   PgUp/PgDn page   / width (80%)   t contents   o open   q/Esc close")
})

test("scroll progress updates at the right edge of the footer", async () => {
  const app = await setup(filler)
  const view = await app.open("my file.md")
  const rows = view.captureCharFrame().trimEnd().split("\n")
  expect(rows[0].trim()).toBe("my file.md")
  expect(rows.at(-1)).toEndWith(" 0%")
  const scrolled = (await view.key("pagedown")).trimEnd().split("\n").at(-1)!
  expect(scrolled).toMatch(/ [1-9]\d?%$/)
  expect(scrolled.length).toBe(rows[1].trimEnd().length)
})

test("slash toggles between centered 80% and full width", async () => {
  const app = await setup("Centered text")
  const view = await app.open("my file.md")
  function check(frame: string, percent: number, inset: number) {
    const rows = frame.split("\n")
    expect(rows[0].indexOf("my file.md")).toBe(inset)
    expect(rows[1].trim().length).toBe(150 - inset * 2)
    expect(rows[2].indexOf("Centered text")).toBe(inset)
    expect(rows.at(-2)?.indexOf("↑")).toBe(inset)
    expect(frame).toContain(`width (${percent}%)`)
  }
  check(view.captureCharFrame(), 80, 17)
  check(await view.key("/"), 100, 2)
  check(await view.key("/"), 80, 17)
})

test("remembers the selected width when reopening the viewer", async () => {
  const app = await setup("Document")
  const view = await app.open("my file.md")
  await view.key("/")
  await view.key("escape")
  const reopened = await app.open("my file.md")
  expect(reopened.captureCharFrame()).toContain("width (100%)")
})

test("resizing a narrow terminal keeps the column centered and hints visible", async () => {
  const app = await setup("Document")
  const view = await app.open("my file.md")
  view.resize(80, 15)
  await view.renderOnce()
  const frame = view.captureCharFrame()
  expect(frame.split("\n")[2].indexOf("Document")).toBe(10)
  expect(frame).toContain("width (80%)")
  expect(frame).toContain("Esc close")
  expect(frame.trimEnd()).toEndWith("100%")
})

test("changing width keeps the current heading in view as paragraphs rewrap", async () => {
  const paragraphs = ("long paragraph ".repeat(9) + "\n\n").repeat(25)
  const app = await setup(`[Jump](#section)\n\n${paragraphs}## Section\n\n${filler}`)
  const view = await app.open("my file.md")
  await view.click("Jump")
  await view.waitForFrame(frame => frame.includes("Section"))
  expect((await view.key("/")).split("\n")[2]).toContain("Section")
  expect((await view.key("/")).split("\n")[2]).toContain("Section")
})

test("changing width keeps the first visible word in a long paragraph", async () => {
  const app = await setup(Array.from({ length: 600 }, (_, i) => `word${i}`).join(" "))
  const view = await app.open("my file.md")
  const before = await view.key("pagedown")
  const firstWord = before.split("\n")[2].trim().split(" ")[0]
  expect(firstWord).not.toBe("word0")
  expect((await view.key("/")).split("\n")[2].trim().split(" ")).toContain(firstWord)
})

test("arrow keys scroll one line in either direction", async () => {
  const app = await setup(filler)
  const view = await app.open("my file.md")
  const initial = view.captureCharFrame()
  const down = await view.key("down")
  expect(down.split("\n").slice(2, 12)).toEqual(initial.split("\n").slice(3, 13))
  expect(await view.key("up")).toBe(initial)
})

test("Page Down and Page Up scroll one viewport at a time", async () => {
  const app = await setup(Array.from({ length: 30 }, (_, i) => `- line ${i}`).join("\n"))
  const view = await app.open("my file.md")
  const initial = view.captureCharFrame()
  expect(initial.split("\n")[12]).toContain("line 10")
  expect((await view.key("pagedown")).split("\n")[2]).toContain("line 11")
  expect(await view.key("pageup")).toBe(initial)
})

test("the mouse wheel scrolls the document", async () => {
  const app = await setup(filler)
  const view = await app.open("my file.md")
  expect(view.captureCharFrame()).toContain("paragraph 0")
  await view.mockMouse.scroll(75, 5, "down")
  await view.waitForFrame(frame => !frame.includes("paragraph 0"))
})

test("clicking a duplicate heading anchor jumps to the correct occurrence", async () => {
  const app = await setup(`[Jump](#step-1)\n\n## Step\n\n${filler}\n\n## Step\n\nTarget\n\n${filler}`)
  const view = await app.open("my file.md")
  await view.click("Jump")
  const after = await view.waitForFrame(frame => frame.includes("Target"))
  expect(after).not.toContain("Jump")
})

test("uses heading labels for anchors and follows links from the visible section", async () => {
  const app = await setup(`[Jump](#read-me)\n\n${filler}\n\n## [Read me](details.md)\n\n${filler}`)
  await app.write("details.md", "Details page")
  const view = await app.open("my file.md")
  await view.click("Jump")
  await view.waitForFrame(frame => frame.includes("Read me"))
  await view.click("Read me")
  await view.waitForFrame(frame => frame.includes("Details page"))
})

test("Escape closes the viewer after following a cross-document link", async () => {
  const app = await setup("[Open](other.md#next-step)")
  await app.write("other.md", `${filler}\n\n## Next step\n\nDestination\n\n${filler}`)
  const view = await app.open("my file.md")
  await view.click("Open")
  await view.waitForFrame(frame => frame.includes("Destination"))
  await view.key("escape")
  expect(app.current()).toEqual({ type: "home" })
})

test("navigates links in tables and keeps the document on broken links", async () => {
  const app = await setup("[Missing](other.md#absent)\n\n| Title |\n|---|\n| [Read](other.md) |")
  await app.write("other.md", "# Another page")
  const view = await app.open("my file.md")
  await view.click("Missing")
  await until(() => app.toast.mock.calls.length > 0)
  expect(view.captureCharFrame()).toContain("Missing")
  expect(app.toast.mock.calls[0]?.[0].message).toContain("#absent")
  await view.renderOnce()
  await view.click("Read")
  await view.waitForFrame(frame => frame.includes("Another page"))
})

async function commitFiles(directory: string) {
  await exec("git", ["init", "-q"], { cwd: directory })
  await exec("git", ["add", "."], { cwd: directory })
  await exec("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "base"], { cwd: directory })
}

test("d opens the diff of a changed file and closing it keeps the reading position", async () => {
  const app = await setup(`${filler}\n\nOld ending`)
  await commitFiles(app.directory)
  await app.write("my file.md", `${filler}\n\nNew ending`)
  const view = await app.open("my file.md")
  await view.waitForFrame(frame => frame.includes("d diff"))
  const before = await view.key("pagedown")
  await view.key("d")
  const diff = await view.waitForFrame(frame => frame.includes("HEAD → working tree"))
  expect(diff).toContain("Old New ending")
  expect(await view.key("d")).toContain("+New ending")
  expect(await view.key("q")).toBe(before)
  expect(app.current().type).toBe("plugin")
})

test("the diff shortcut is hidden for unchanged, untracked and non-Git files", async () => {
  const app = await setup("Committed")
  const expectHidden = async (file: string) => {
    const view = await app.open(file)
    // Give the background Git check time to finish.
    await Bun.sleep(200)
    await view.renderOnce()
    expect(view.captureCharFrame()).not.toContain("d diff")
    expect(view.bindings()).not.toContain("d")
    await view.dispose()
  }
  await expectHidden("my file.md")
  await commitFiles(app.directory)
  await app.write("untracked.md", "Untracked")
  await expectHidden("my file.md")
  await expectHidden("untracked.md")
})

test("the diff shortcut follows the current file after opening a link", async () => {
  const app = await setup("[Open](other.md)")
  await app.write("other.md", "# Other\n\n[Back](my%20file.md)")
  await commitFiles(app.directory)
  await app.write("other.md", "# Other edited\n\n[Back](my%20file.md)")
  const view = await app.open("my file.md")
  expect(view.bindings()).not.toContain("d")
  await view.click("Open")
  await view.waitForFrame(frame => frame.includes("Back") && frame.includes("d diff"))
  await view.click("Back")
  await view.waitForFrame(frame => frame.includes("Open") && !frame.includes("d diff"))
})

test("the picker marks modified and new files", async () => {
  const app = await setup("Before")
  await app.write("same.md", "Same")
  await commitFiles(app.directory)
  await app.write("my file.md", "After")
  await app.write("new.md", "New")
  await app.open()
  const { options } = app.select.mock.calls[0][0]
  expect(options.map(({ value, footer }) => [value, footer])).toEqual([
    ["my file.md", "±"], ["new.md", "+"], ["same.md", undefined],
  ])
})
