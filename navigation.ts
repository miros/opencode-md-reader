import { dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { exec, isMarkdown, requireFile, resolvePath } from "./files"

type Link =
  | { kind: "markdown"; path: string; anchor: string }
  | { kind: "browser"; url: string }
  | { kind: "image" | "zed"; path: string }

export function resolveLink(current: string, href: string): Link {
  const url = href.trim()
  if (/^https?:\/\//i.test(url)) return { kind: "browser", url: new URL(url).href }
  if (/^zed:\/\/file\//i.test(url)) return { kind: "zed", path: decodeURIComponent(new URL(url).pathname) }
  if (/^\/\//.test(url) || (/^[a-z][\w+.-]*:/i.test(url) && !/^file:\/\//i.test(url))) {
    throw new Error(`Unsupported link: ${url}`)
  }
  const hash = url.indexOf("#")
  const anchor = hash < 0 ? "" : decodeURIComponent(url.slice(hash + 1))
  const file = (hash < 0 ? url : url.slice(0, hash)).split("?")[0]
  const path = !file ? current : /^file:\/\//i.test(file)
    ? fileURLToPath(file)
    : resolvePath(dirname(current), decodeURIComponent(file))
  if (isMarkdown(path)) return { kind: "markdown", path, anchor }
  if (/\.(png|jpe?g|gif|webp|svg|bmp|tiff?|heic|avif)$/i.test(path)) return { kind: "image", path }
  const line = /^L(\d+)(?:-L?\d+)?$/.exec(anchor)?.[1]
  return { kind: "zed", path: line ? `${path}:${line}` : path }
}

export async function openWithDefaultApp(target: string) {
  await exec("/usr/bin/open", [target])
}

export async function openExternal(link: Exclude<Link, { kind: "markdown" }>) {
  if (link.kind === "browser") return openWithDefaultApp(link.url)
  await requireFile(link.kind === "image" ? link.path : link.path.replace(/:\d+(?::\d+)?$/, ""))
  if (link.kind === "image") return openWithDefaultApp(link.path)
  return exec("zed", ["--classic", link.path])
}

