import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseComparison, readDiff } from "./diff"
import { exec } from "./files"

let directory: string
beforeEach(async () => {
  directory = await mkdtemp(join(await realpath(tmpdir()), "md-diff-"))
})
afterEach(() => rm(directory, { recursive: true, force: true }))

test("only accepts complete comparisons with literal paths and revisions", () => {
  expect(parseComparison("git\ndocs/my guide.md\norigin/main\nHEAD~2")).toMatchObject({
    file: "docs/my guide.md", base: "origin/main", tip: "HEAD~2",
  })
  for (const text of [
    "git\n--output=x.md", "git\n../other.md", "git\n/tmp/../file.md", "git\n*.md",
    "git\n//host/file.md", "git\n/tmp/$(echo test).md",
    "git\nfile.md\n--ext-diff", "git\nfile.md\nHEAD;echo", "git\nfile.md\nHEAD:path",
    "git\nfile.md\nHEAD\nmain\nextra", "file\none.md\n<(echo test)", "file\none.md\n$(echo hi).md",
    "file\none.md\ntwo.md\nthree.md", "file\none.md", "file\none.md\nnotes.txt", "exec\nfile.md",
  ]) expect(parseComparison(text)).toBeUndefined()
})

test("file diffs distinguish identical files, changes, and unsafe paths", async () => {
  await writeFile(join(directory, "a.md"), "before\n")
  await writeFile(join(directory, "b c.md"), "after\n")
  expect(await readDiff(directory, "file\na.md\nb c.md")).toContain("-before\n+after")
  expect(await readDiff(directory, `file\na.md\n${directory}/b c.md`)).toContain("-before\n+after")
  expect(await readDiff(directory, "file\na.md\na.md")).toBe("")
  await symlink("a.md", join(directory, "link.md"))
  await expect(readDiff(directory, "file\nlink.md\na.md")).rejects.toThrow("regular")
  await expect(readDiff(directory, `git\n${directory}/link.md`)).rejects.toThrow("regular")
  await expect(readDiff(directory, "file\na.md\n<(echo hi)")).rejects.toThrow("Invalid")
})

test("absolute paths resolve the target repository even for deleted directories", async () => {
  const cwd = join(directory, "other repo")
  const file = join(cwd, "docs", "guide.md")
  await mkdir(join(cwd, "docs"), { recursive: true })
  await exec("git", ["init", "-q"], { cwd })
  await writeFile(file, "original\n")
  await exec("git", ["add", "."], { cwd })
  await exec("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "base"], { cwd })
  await writeFile(file, "edited\n")
  const target = `git\n${file}`
  expect(await readDiff(directory, target)).toContain("-original\n+edited")
  expect(await readDiff(directory, `${target}\nHEAD\nHEAD`)).toBe("")
  await symlink(cwd, join(directory, "alias"))
  await expect(readDiff(directory, `git\n${directory}/alias/docs/guide.md`)).rejects.toThrow("regular")
  await rm(join(cwd, "docs"), { recursive: true })
  expect(await readDiff(directory, target)).toContain("-original")
})

test("Git diffs resolve revisions and compare the selected path only", async () => {
  const git = (...args: string[]) => exec("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: directory })
  await git("init", "-q")
  for (const version of ["first", "second"]) {
    await writeFile(join(directory, "my file.md"), `${version}\n`)
    await writeFile(join(directory, "other.md"), `other ${version}\n`)
    await git("add", ".")
    await git("commit", "-qm", version)
  }
  await writeFile(join(directory, "my file.md"), "current\n")
  const text = "git\nmy file.md"
  expect(await readDiff(directory, text)).toContain("-second\n+current")
  expect(await readDiff(directory, `${text}\nHEAD~1`)).toContain("-first\n+current")
  const diff = await readDiff(directory, `${text}\nHEAD~1\nHEAD`)
  expect(diff).toContain("-first\n+second")
  expect(diff).not.toContain("other")
  await expect(readDiff(directory, `${text}\nunknown`)).rejects.toThrow()
  await expect(readDiff(directory, "git\nmissing.md")).rejects.toThrow("missing")
  await rm(join(directory, "my file.md"))
  expect(await readDiff(directory, text)).toContain("-second")
})
