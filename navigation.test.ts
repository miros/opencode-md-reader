import { expect, test } from "bun:test"
import { resolveLink } from "./navigation"

const current = "/repo/docs/index.md"

test("resolves Markdown links and fragments relative to the document", () => {
  expect(resolveLink(current, "../Quick%20Start.md#first-steps")).toEqual({
    kind: "markdown", path: "/repo/Quick Start.md", anchor: "first-steps",
  })
  expect(resolveLink(current, "#install")).toEqual({ kind: "markdown", path: current, anchor: "install" })
})

test("routes web, image and source links to their applications", () => {
  expect(resolveLink(current, "https://example.com/a#b")).toEqual({ kind: "browser", url: "https://example.com/a#b" })
  expect(resolveLink(current, "image.png")).toEqual({ kind: "image", path: "/repo/docs/image.png" })
  expect(resolveLink(current, "../main.ts#L11")).toEqual({ kind: "zed", path: "/repo/main.ts:11" })
  expect(resolveLink(current, "zed://file/repo/main.ts:11")).toEqual({ kind: "zed", path: "/repo/main.ts:11" })
})

test("rejects unsupported URL schemes", () => {
  for (const href of ["javascript:alert(1)", "data:text/html,test", "ssh://example.com", "//example.com"]) {
    expect(() => resolveLink(current, href)).toThrow("Unsupported link")
  }
})

