import { lstat, readFile } from "node:fs/promises"
import { dirname, isAbsolute, join, relative, resolve } from "node:path"
import { exec, isMarkdown } from "./files"

type Comparison =
  | { kind: "file"; before: string; after: string }
  | { kind: "git"; file: string; base: string; tip?: string }

function validPath(path: string) {
  return isMarkdown(path) && path.replace(/^\//, "").split("/").every(part =>
    /^[\p{L}\p{N}_.][\p{L}\p{N}_. -]*$/u.test(part) &&
    part !== "." && part !== ".." && part.trimEnd() === part)
}

function validRevision(value: string) {
  return /^[a-z0-9_][a-z0-9_./-]*(?:[~^]\d*)*$/i.test(value) && !value.includes("..")
}

export function parseComparison(text: string): Comparison | undefined {
  const [kind, path, first, second, extra] = text.replace(/\r?\n$/, "").split(/\r?\n/)
  if (extra !== undefined || !path || !validPath(path)) return
  if (kind === "file" && first && validPath(first) && second === undefined) {
    return { kind, before: path, after: first }
  }
  if (kind === "git" && validRevision(first ?? "HEAD") && (second === undefined || validRevision(second))) {
    return { kind, file: path, base: first ?? "HEAD", tip: second }
  }
}

export function describeComparison(spec: Comparison) {
  return spec.kind === "file" ? `${spec.before} → ${spec.after}`
    : `${spec.file} (${spec.base} → ${spec.tip ?? "working tree"})`
}

async function checkFile(directory: string, file: string, allowDeleted = false) {
  let path = isAbsolute(file) ? "/" : directory
  const target = join(path, file)
  for (const part of file.replace(/^\//, "").split("/")) {
    path = join(path, part)
    const stat = await lstat(path).catch(error => {
      if (allowDeleted && error.code === "ENOENT") return
      throw error
    })
    // Git can compare a deleted file even when its parent directory is gone.
    if (!stat) return dirname(path)
    if (path === target ? !stat.isFile() : !stat.isDirectory()) {
      throw new Error(`Expected a regular Markdown file: ${file}`)
    }
  }
  return dirname(target)
}

export async function readDiff(directory: string, text: string) {
  return (await readComparison(directory, text)).patch
}

export async function readComparison(directory: string, text: string) {
  const spec = parseComparison(text)
  if (!spec) throw new Error("Invalid Markdown comparison")
  const options = { cwd: directory, timeout: 10000, maxBuffer: 2 * 1024 * 1024 }
  const local = (path: string) => readFile(resolve(directory, path), "utf8")
  if (spec.kind === "file") {
    await Promise.all([checkFile(directory, spec.before), checkFile(directory, spec.after)])
    let patch = ""
    try {
      await exec("diff", ["-u", "--", spec.before, spec.after], options)
    } catch (error) {
      // diff exits with status 1 when it finds changes.
      const { code, stdout } = error as { code?: number; stdout?: string }
      if (code !== 1 || typeof stdout !== "string") throw error
      patch = stdout
    }
    const [before, after] = await Promise.all([local(spec.before), local(spec.after)])
    return { before, after, patch }
  }

  const absolute = isAbsolute(spec.file)
  const cwd = absolute ? await checkFile(directory, spec.file, true) : directory
  const file = absolute ? relative(cwd, spec.file) : spec.file
  const git = async (...args: string[]) => (await exec("git", [
    "--no-pager", "--literal-pathspecs", "-c", "core.fsmonitor=false", ...args,
  ], { ...options, cwd })).stdout
  const commit = async (rev: string) =>
    (await git("rev-parse", "--verify", "--end-of-options", `${rev}^{commit}`)).trim()
  const revisions = [await commit(spec.base)]
  if (spec.tip) revisions.push(await commit(spec.tip))
  else if (!absolute) await checkFile(directory, file, true)
  const blob = async (rev: string) => {
    const entry = await git("ls-tree", rev, "--", file)
    if (entry && !/^100(?:644|755) blob /.test(entry)) throw new Error(`Expected a Markdown file: ${spec.file}`)
    return entry.split(/\s/)[2]
  }
  const blobs = await Promise.all(revisions.map(blob))
  if (!blobs.some(Boolean) && (spec.tip || !(await git("ls-files", "--", file)))) {
    throw new Error(`Untracked or missing file: ${spec.file}`)
  }
  const patch = await git("diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--unified=3",
    "--output-indicator-new=+", "--output-indicator-old=-", "--output-indicator-context= ",
    ...revisions, "--", file)
  const readBlob = (id: string) => id ? git("cat-file", "blob", id) : ""
  const [before, after] = await Promise.all([
    readBlob(blobs[0]),
    spec.tip ? readBlob(blobs[1]) : local(spec.file).catch(error => {
      if (error.code === "ENOENT") return ""
      throw error
    }),
  ])
  return { before, after, patch }
}
