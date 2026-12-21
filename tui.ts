import { Plugin } from "@opencode/plugin/tui"
import { listMarkdown, readMarkdown, resolvePath } from "./files"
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
        close: () => router.navigate(data!.previous),
      }),
    })
    context.keymap.layer(() => ({
      mode: "global",
      commands: [{
        id: "opencode-md-reader.open",
        title: "View Markdown",
        palette: true,
        slash: { name: "md", arguments: true },
        enabled: () => router.current().type !== "plugin",
        async run(input) {
          const previous = { ...router.current() }
          const session = previous.type === "session" ? context.data.session.get(previous.sessionID) : undefined
          const directory = session?.location?.directory ?? (context.location ?? context.data.location.default()).directory
          try {
            let file = input?.trim().replace(/^@/, "").replace(/^(["'])(.*)\1$/, "$2")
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
            router.navigate({ type: "plugin", name, data: { previous, document } })
          } catch (error) {
            toast.show({ variant: "error", message: error instanceof Error ? error.message : String(error) })
          }
        },
      }],
    }))
    return unregister
  },
})
