/**
 * 스마트 청킹: 문단(\n\n) → 문장 종결(.?!) 순서로 경계를 찾아
 * maxChars 이하의 청크로 나눈다. 문장 중간은 최후의 수단으로만 자른다.
 */

// 문장 종결부호(+닫는 따옴표/괄호) 뒤의 공백에서 분리
const SENTENCE_RE = /[^.?!。？！…]+(?:[.?!。？！…]+["'”’」』)\]]*|$)\s*/g

export function splitSentences(text: string): string[] {
  const out = text.match(SENTENCE_RE)?.map((s) => s.trim()).filter(Boolean)
  return out && out.length ? out : [text.trim()].filter(Boolean)
}

/** 한 문장이 maxChars를 넘을 때: 쉼표 → 공백 → 강제 절단 순으로 자른다 */
function hardSplit(sentence: string, maxChars: number): string[] {
  const out: string[] = []
  let rest = sentence
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars)
    let cut = Math.max(window.lastIndexOf(','), window.lastIndexOf('，'), window.lastIndexOf('、')) + 1
    if (cut < maxChars * 0.4) cut = window.lastIndexOf(' ') + 1
    if (cut < maxChars * 0.4) cut = maxChars
    out.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) out.push(rest)
  return out
}

/** 조각들을 구분자로 이어 붙이며 maxChars 이하로 탐욕적으로 묶는다 */
function pack(pieces: string[], maxChars: number, joiner: string): string[] {
  const out: string[] = []
  let cur = ''
  for (const p of pieces) {
    if (!cur) cur = p
    else if (cur.length + joiner.length + p.length <= maxChars) cur += joiner + p
    else {
      out.push(cur)
      cur = p
    }
  }
  if (cur) out.push(cur)
  return out
}

export function chunkText(raw: string, maxChars: number): string[] {
  const text = raw.replace(/\r\n?/g, '\n').trim()
  if (!text) return []

  const paragraphs = text
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean)

  // 1단계: 문단 단위. 너무 긴 문단만 문장 단위로 쪼갠다.
  const units: string[] = []
  for (const para of paragraphs) {
    if (para.length <= maxChars) {
      units.push(para)
      continue
    }
    const sentences = splitSentences(para).flatMap((s) =>
      s.length > maxChars ? hardSplit(s, maxChars) : [s],
    )
    units.push(...pack(sentences, maxChars, ' '))
  }

  // 2단계: 짧은 문단들은 문단 경계를 유지한 채 한 청크로 묶는다.
  return pack(units, maxChars, '\n\n')
}

/**
 * 청크 하나를 둘로 나눈다. cursor가 유효하면 그 위치에서,
 * 아니면 가운데에 가장 가까운 문단/문장 경계에서 나눈다.
 */
export function splitChunkText(text: string, cursor?: number): [string, string] | null {
  if (cursor !== undefined && cursor > 0 && cursor < text.length) {
    const a = text.slice(0, cursor).trim()
    const b = text.slice(cursor).trim()
    if (a && b) return [a, b]
  }
  const mid = text.length / 2
  const candidates: number[] = []
  for (const m of text.matchAll(/\n\s*\n+/g)) candidates.push(m.index + m[0].length)
  if (!candidates.length) {
    for (const m of text.matchAll(/[.?!。？！…]+["'”’」』)\]]*\s+/g)) candidates.push(m.index + m[0].length)
  }
  if (!candidates.length) return null
  const cut = candidates.reduce((best, c) => (Math.abs(c - mid) < Math.abs(best - mid) ? c : best))
  const a = text.slice(0, cut).trim()
  const b = text.slice(cut).trim()
  return a && b ? [a, b] : null
}
