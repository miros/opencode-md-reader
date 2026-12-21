import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { listMarkdown, readMarkdown, resolvePath } from "./files"

const directories: string[] = []
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "md-viewer-"))
  directories.push(directory)
  return directory
}
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true })
})

test("resolves relative, absolute and home paths", () => {
  expect(resolvePath("/repo/docs", "../index.md")).toBe("/repo/index.md")
  expect(resolvePath("/repo", "/notes/test.md")).toBe("/notes/test.md")
  expect(resolvePath("/repo", "~/test.md")).toBe(join(homedir(), "test.md"))
})

test("reads paths containing spaces without shell expansion", async () => {
  const path = join(await fixture(), "a $HOME file.MD")
  await writeFile(path, "Hello!")
  expect((await readMarkdown(path)).content).toBe("Hello!")
})

test("reports missing files, directories and unsupported extensions", async () => {
  const directory = await fixture()
  await expect(readMarkdown(join(directory, "gone.md"))).rejects.toThrow("ENOENT")
  const folder = join(directory, "folder.md")
  await mkdir(folder)
  await expect(readMarkdown(folder)).rejects.toThrow("Not a regular file")
  await expect(readMarkdown(join(directory, "file.txt"))).rejects.toThrow("Expected a Markdown file")
})

test("the picker excludes ignored files and reports an empty directory", async () => {
  const directory = await fixture()
  expect(await listMarkdown(directory)).toEqual([])
  await writeFile(join(directory, ".gitignore"), "private.md\n")
  for (const file of ["README.md", "notes.MDX", "private.md", "notes.txt"]) await writeFile(join(directory, file), "")
  expect(await listMarkdown(directory)).toEqual(["README.md", "notes.MDX"])
})
