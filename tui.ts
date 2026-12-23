import { Plugin } from "@opencode/plugin/tui"
import { BoxRenderable, MouseButton, t, TextRenderable, underline } from "@opentui/core"
import { isMarkdown, listChanges, listMarkdown, readMarkdown, resolvePath } from "./files"
import { Viewer } from "./viewer"
import { describeComparison, parseComparison, readComparison } from "./diff"
import { DiffViewer } from "./diff-viewer"

const name = "opencode-md-reader"

export default Plugin.define({
  id: "opencode-md-reader.tui",
  setup(context) {
    const { router, dialog, toast } = context.ui
    const unregister = router.register({
      name,
      render: ({ data }) => {
        const close = () => router.navigate(data!.previous)
        if (data!.comparison) return DiffViewer({ context, close, ...data!.comparison })
        return Viewer({ context, close, initial: data!.document, anchor: data!.anchor })
      },
    })
    async function open(target: { file?: string; anchor?: string } | { comparison: string; title: string }) {
      const previous = { ...router.current() }
      const session = previous.type === "session" ? context.data.session.get(previous.sessionID) : undefined
      const directory = session?.location?.directory ?? (context.location ?? context.data.location.default()).directory
      try {
        if ("comparison" in target) {
          const documents = await readComparison(directory, target.comparison)
          router.navigate({ type: "plugin", name, data: { previous, comparison: { title: target.title, ...documents } } })
          return
        }
        let { file, anchor } = target
        if (!file) {
          const [files, { modified, untracked }] = await Promise.all([listMarkdown(directory), listChanges(directory)])
          if (!files.length) throw new Error("No Markdown files found")
          file = await dialog.select({
            title: "View Markdown",
            options: files.map(value => ({
              title: value, value,
              footer: modified.has(value) ? "±" : untracked.has(value) ? "+" : undefined,
            })),
          })
          if (!file) return
        }
        const document = await readMarkdown(resolvePath(directory, file))
        router.navigate({ type: "plugin", name, data: { previous, document, anchor } })
      } catch (error) {
        toast.show({ variant: "error", message: error instanceof Error ? error.message : String(error) })
      }
    }

    function reference(label: string, target: string, click: () => void) {
      const row = new BoxRenderable(context.renderer, { flexDirection: "row", gap: 1 })
      row.add(new TextRenderable(context.renderer, {
        content: t`[📖 ${underline(label)}]`,
        fg: context.theme.hue.accent[500],
        selectable: false,
        flexShrink: 0,
        alignSelf: "flex-start",
        onMouseUp(event) {
          if (event.button !== MouseButton.LEFT || event.isDragging) return
          event.stopPropagation()
          click()
        },
      }))
      row.add(new TextRenderable(context.renderer, {
        content: target,
        fg: context.theme.text.base,
        selectable: true,
        flexShrink: 1,
      }))
      return row
    }

    const unregisterBlock = context.markdown.registerCodeBlockRenderer("md-view", block => {
      const target = block.text.trim()
      if (!block.closed || /[\r\n]|^[a-z][\w+.-]*:|^\/\//i.test(target)) return
      const [file, anchor, extra] = target.split("#")
      if (!isMarkdown(file) || extra !== undefined) return
      return reference("View", target, () => open({ file, anchor }))
    })
    const unregisterDiff = context.markdown.registerCodeBlockRenderer("md-diff", block => {
      if (!block.closed) return
      const comparison = block.text
      const spec = parseComparison(comparison)
      if (!spec) return
      const title = describeComparison(spec)
      return reference("Diff", title, () => open({ comparison, title }))
    })

    context.keymap.layer(() => ({
      mode: "global",
      commands: [{
        id: "opencode-md-reader.open",
        title: "View Markdown",
        palette: true,
        slash: { name: "md", arguments: true },
        enabled: () => router.current().type !== "plugin",
        run(input) {
          return open({ file: input?.trim().replace(/^@/, "").replace(/^(["'])(.*)\1$/, "$2") })
        },
      }],
    }))
    return () => {
      unregisterBlock()
      unregisterDiff()
      unregister()
    }
  },
})
