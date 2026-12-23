import { execFile } from "node:child_process"
import { readFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { resolve } from "node:path"
import { promisify } from "node:util"

export const exec = promisify(execFile)
export const isMarkdown = (path: string) => /\.(md|markdown|mdx)$/i.test(path)

export function resolvePath(directory: string, input: string) {
  return input.startsWith("~/") ? resolve(homedir(), input.slice(2)) : resolve(directory, input)
}

export async function listMarkdown(directory: string) {
  try {
    const { stdout } = await exec("rg", [
      "--files", "--null", "--hidden", "--no-require-git", "-g", "!.git",
      "--type-add", "mdviewer:*.[mM]*", "-tmdviewer",
    ], { cwd: directory, maxBuffer: 16 * 1024 * 1024 })
    return stdout.split("\0").filter(isMarkdown).sort()
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === 1) return []
    throw error
  }
}

export async function listChanges(directory: string) {
  const git = async (...args: string[]) => {
    try {
      const { stdout } = await exec("git", ["-c", "core.fsmonitor=false", ...args], {
        cwd: directory, timeout: 10000, maxBuffer: 16 * 1024 * 1024,
      })
      return stdout.split("\0").filter(isMarkdown)
    } catch {
      return []
    }
  }
  const [modified, untracked] = await Promise.all([
    git("diff", "--name-only", "-z", "--relative", "--no-ext-diff", "--no-textconv", "HEAD"),
    git("ls-files", "--others", "--exclude-standard", "-z"),
  ])
  return { modified: new Set(modified), untracked: new Set(untracked) }
}

export async function requireFile(path: string) {
  if (!(await stat(path)).isFile()) throw new Error(`Not a regular file: ${path}`)
}

export async function readMarkdown(path: string) {
  if (!isMarkdown(path)) throw new Error(`Expected a Markdown file: ${path}`)
  await requireFile(path)
  return { path, content: await readFile(path, "utf8") }
}

export type Document = Awaited<ReturnType<typeof readMarkdown>>
