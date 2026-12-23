import { diffArrays } from "diff"
import { lexer, type Token, type Tokens } from "marked"

export type Pair<T> = { before?: T; after?: T }
export type Block = Pair<Token>
export type Section = { hidden: boolean; blocks: Block[] }

// Keep exact matches as anchors. Pair replacements only within the gaps.
function align<T>(before: T[], after: T[], key: (item: T) => string, pair?: (item: T) => string): Pair<T>[] {
  const changes = diffArrays(before.map(key), after.map(key), { maxEditLength: 2000 })
  if (!changes) return [...before.map(before => ({ before })), ...after.map(after => ({ after }))]
  const result: Pair<T>[] = []
  let left = 0
  let right = 0
  for (let i = 0; i < changes.length; i++) {
    const change = changes[i]
    const next = changes[i + 1]
    if (pair && change.removed && next?.added) {
      for (const row of align(before.slice(left, left + change.count), after.slice(right, right + next.count), pair)) {
        result.push(row)
      }
      left += change.count
      right += next.count
      i++
      continue
    }
    for (let j = 0; j < change.count; j++) {
      result.push({ before: change.added ? undefined : before[left++], after: change.removed ? undefined : after[right++] })
    }
  }
  return result
}

function blocks(source: string) {
  return lexer(source).filter(token => token.type !== "space")
}

function key(block: Token) {
  const raw = block.raw.trimEnd()
  // Keep explicit Markdown line breaks while ignoring soft paragraph wrapping.
  return block.type === "paragraph" ? raw.replace(/(?<!  |\\)\n/g, " ") : raw
}

export function changed({ before, after }: Block) {
  return !before || !after || key(before) !== key(after)
}

export function compareDocuments(before: string, after: string) {
  const rows = align(blocks(before), blocks(after), key, block => block.type)
  const visible = new Set<number>()
  let heading = -1
  for (const [i, row] of rows.entries()) {
    if ((row.after ?? row.before)?.type === "heading") heading = i
    if (!changed(row)) continue
    visible.add(heading).add(i - 1).add(i).add(i + 1)
  }
  const sections: Section[] = []
  for (const [i, row] of rows.entries()) {
    const hidden = !visible.has(i)
    if (sections.at(-1)?.hidden !== hidden) sections.push({ hidden, blocks: [] })
    sections.at(-1)!.blocks.push(row)
  }
  return sections
}

export function compareRows(before: Tokens.Table, after: Tokens.Table) {
  return align(before.rows, after.rows, row => row.map(cell => cell.text).join("\0"), row => row[0].text)
}

export function compareItems(before: Tokens.List, after: Tokens.List) {
  return align(before.items, after.items, item => item.raw.trimEnd(), item => item.type)
}

export type Word = { text: string; styles: string[]; href?: string }

function words(tokens: Token[], styles: string[] = [], href?: string): Word[] {
  return tokens.flatMap(token => {
    const nested = token.type === "text" ? styles : [...styles, token.type]
    if ("tokens" in token && token.tokens?.length) return words(token.tokens, nested, token.type === "link" ? token.href : href)
    const text = token.type === "br" ? "\n" : ("text" in token ? token.text : token.raw).replace(/\n/g, " ")
    return (text.match(/[\p{L}\p{N}_]+|\s+|./gu) ?? []).map((text: string) => ({ text, styles: nested, href }))
  })
}

export function compareWords(before: Token[], after: Token[]) {
  const pairs = align(words(before), words(after), word => JSON.stringify(word))
  const result: Pair<Word>[] = []
  const same = (pair: Pair<Word>) => pair.before && pair.after
  for (let start = 0; start < pairs.length;) {
    if (same(pairs[start])) {
      result.push(pairs[start++])
      continue
    }

    // Spaces, punctuation and short isolated words can split a rewrite into alternating edits.
    let end = start
    while (end < pairs.length) {
      while (end < pairs.length && !same(pairs[end])) end++
      let next = end
      let shared = ""
      while (next < pairs.length && same(pairs[next])) shared += pairs[next++].after!.text
      const anchors = shared.match(/[\p{L}\p{N}_]+/gu) ?? []
      if (next === pairs.length || anchors.length > 1 || (anchors[0]?.length ?? 0) >= 5 || shared.includes("\n")) break
      end = next
    }
    const phrase = pairs.slice(start, end)
    if (phrase.some(pair => !pair.after) && phrase.some(pair => !pair.before)) {
      for (const { before } of phrase) if (before) result.push({ before })
      for (const { after } of phrase) if (after) result.push({ after })
    } else {
      for (const pair of phrase) result.push(pair)
    }
    start = end
  }
  return result
}
