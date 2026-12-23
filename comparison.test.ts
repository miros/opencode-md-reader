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
