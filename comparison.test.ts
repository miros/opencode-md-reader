import { expect, test } from "bun:test"
import { Lexer } from "marked"
import { changed, compareDocuments, compareWords } from "./comparison"

test("soft wrapping does not count as an edit but hard breaks do", () => {
  const source = "Read the guide."
  const changes = (next: string) => compareDocuments(source, next).flatMap(group => group.blocks).filter(changed)
  expect(changes("Read the\nguide.")).toHaveLength(0)
  expect(changes("Read the  \nguide.")).toHaveLength(1)
})

test("an edit inside a fence preserves both complete code blocks", () => {
  const old = "```ts\nconst old = 1\n```"
  const current = old.replace("old", "next")
  const [block] = compareDocuments(old, current)[0].blocks
  expect(block.before?.raw).toBe(old)
  expect(block.after?.raw).toBe(current)
})

test("inline changes keep emphasis and code while matching unchanged words", () => {
  const edits = compareWords(Lexer.lexInline("A **red** `flag`"), Lexer.lexInline("A **blue** `flag`"))
  expect(edits.filter(word => !word.after).map(word => word.before?.text)).toEqual(["red"])
  expect(edits.filter(word => !word.before).map(word => word.after?.text)).toEqual(["blue"])
  expect(edits.at(-1)?.after?.styles).toContain("codespan")
})

test("rewritten sentences show the old phrase followed by the new phrase", () => {
  const old = "even if the token is unknown. Its absence identifies"
  const current = "and `stream-event` identifies a broker event. Only a delivery with neither property is"
  const edits = compareWords(Lexer.lexInline(`error ${old} a record.`), Lexer.lexInline(`error ${current} a record.`))
  const runs: { kind: string; text: string }[] = []
  for (const { before, after } of edits) {
    const kind = !after ? "-" : !before ? "+" : "="
    if (runs.at(-1)?.kind !== kind) runs.push({ kind, text: "" })
    runs.at(-1)!.text += (after ?? before)!.text
  }
  expect(runs.map(run => run.kind)).toEqual(["=", "-", "+", "="])
  expect(runs[1].text.trim()).toBe(old)
  expect(runs[2].text.trim()).toBe(current.replaceAll("`", ""))
})

test("independent substitutions preserve the text between them", () => {
  const edits = compareWords(Lexer.lexInline("red apples and green pears"), Lexer.lexInline("gold apples and ripe pears"))
  expect(edits.filter(word => word.after && word.before).map(word => word.after!.text).join("")).toBe(" apples and  pears")
})
