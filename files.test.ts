import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { exec, listChanges, listMarkdown, readMarkdown, resolvePath } from "./files"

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

test("lists modified and new files relative to a repository subdirectory", async () => {
  const cwd = await fixture()
  const docs = join(cwd, "docs")
  await mkdir(docs)
  for (const file of ["same.md", "staged.md", "my guide.md"]) await writeFile(join(docs, file), "before")
  await writeFile(join(cwd, "outside.md"), "before")
  await exec("git", ["init", "-q"], { cwd })
  await exec("git", ["add", "."], { cwd })
  await exec("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "base"], { cwd })
  for (const file of ["docs/staged.md", "docs/my guide.md", "outside.md"]) await writeFile(join(cwd, file), "after")
  await exec("git", ["add", "docs/staged.md"], { cwd })
  await writeFile(join(docs, "new.md"), "")
  expect(await listChanges(docs)).toEqual({
    modified: new Set(["my guide.md", "staged.md"]), untracked: new Set(["new.md"]),
  })
})

test("lists no changes outside a Git repository", async () => {
  const directory = await fixture()
  await writeFile(join(directory, "file.md"), "")
  expect(await listChanges(directory)).toEqual({ modified: new Set(), untracked: new Set() })
})
