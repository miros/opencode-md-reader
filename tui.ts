import { Plugin } from "@opencode/plugin/tui"
import { MouseButton, t, TextRenderable, underline } from "@opentui/core"
import { isMarkdown, listMarkdown, readMarkdown, resolvePath } from "./files"
import { Viewer } from "./viewer"

const name = "opencode-md-reader"

export default Plugin.define({
  id: "opencode-md-reader.tui",
  setup(context) {
    const { router, dialog, toast } = context.ui
    const unregister = router.register({
      name,
      render: ({ data }) => Viewer({
        context,
        initial: data!.document,
        anchor: data!.anchor,
        close: () => router.navigate(data!.previous),
      }),
    })
    async function open(file?: string, anchor?: string) {
      const previous = { ...router.current() }
      const session = previous.type === "session" ? context.data.session.get(previous.sessionID) : undefined
      const directory = session?.location?.directory ?? (context.location ?? context.data.location.default()).directory
      try {
        if (!file) {
          const files = await listMarkdown(directory)
          if (!files.length) throw new Error("No Markdown files found")
          file = await dialog.select({
            title: "View Markdown",
            options: files.map(value => ({ title: value, value })),
          })
          if (!file) return
        }
        const document = await readMarkdown(resolvePath(directory, file))
        router.navigate({ type: "plugin", name, data: { previous, document, anchor } })
      } catch (error) {
        toast.show({ variant: "error", message: error instanceof Error ? error.message : String(error) })
      }
    }

    const unregisterBlock = context.markdown.registerCodeBlockRenderer("md-view", block => {
      const target = block.text.trim()
      if (!block.closed || /[\r\n]|^[a-z][\w+.-]*:|^\/\//i.test(target)) return
      const [file, anchor, extra] = target.split("#")
      if (!isMarkdown(file) || extra !== undefined) return
      return new TextRenderable(context.renderer, {
        content: t`[📖 ${underline("View")}] ${target}`,
        fg: context.theme.hue.accent[500],
        selectable: false,
        alignSelf: "flex-start",
        onMouseUp(event) {
          if (event.button !== MouseButton.LEFT || event.isDragging) return
          event.stopPropagation()
          void open(file, anchor)
        },
      })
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
          return open(input?.trim().replace(/^@/, "").replace(/^(["'])(.*)\1$/, "$2"))
        },
      }],
    }))
    return () => {
      unregisterBlock()
      unregister()
    }
  },
})
