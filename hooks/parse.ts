import type { Answer, Ask, Board, Check, Loop, Milestone, Task, TaskState } from '../types'

// goaljaby canonical headings (templates.md §헤딩 맵): ko / en
const H = {
  // 번호는 1·1b·A·A1·W5-1, 뒤에 괄호 설명이 붙을 수 있고, 이름 앞은 쌍점이나 줄표다
  milestone: /^##\s*(?:마일스톤|Milestone)\s*(\d+[a-z]?|[A-Z]{1,3}\d*(?:-[A-Z]?\d+)?)\s*(?:\([^)]*\)\s*)?(?:[:：]|\.(?!\d)|\s[—–-](?=\s))\s*(.+?)\s*$/,
  // 번호는 있는데 위 모양이 아닌 단계 제목. 묶음 제목(`## 마일스톤 (≤5)`)은 걸리지 않는다
  numbered: /^##\s*(?:마일스톤|Milestone)\s*(\d+[a-z]?|[A-Z]{1,3}\d*(?:-[A-Z]?\d+)?)(?=\s|$|[(:：.—–-])/,
  // 한국어·영어가 아닌 골은 "마일스톤"이라는 낱말도 그 언어로 적힌다. 아래에 그 번호의 작업(M1-T1)이 있을 때만 단계로 본다
  foreign: /^##\s+[^\d|:：]{1,40}?\s*(\d+[a-z]?)\s*(?:[:：]|\s[—–-](?=\s))\s*(.+?)\s*$/,
  labelled: /^\s*[-*]\s+(?!\[)[^:：]{1,30}[:：]\s*(.+)$/,
  // 비표준 PLAN: 표 행 `| M1a 이름 | 범위 | ...`, 헤딩 `### M2 이름`, 목록 `- M3: 이름`
  loose: [
    /^\|\s*\**M(\d+[a-z]?)\**\s+([^|]+?)\s*\|/,
    /^#{2,4}\s*M(\d+[a-z]?)[\s:：.\-—]+(.+?)\s*$/,
    /^\s*(?:[-*]|\d+\.)\s*\**M(\d+[a-z]?)\**[\s:：.\-—]+(.+?)\s*$/,
  ],
  goal: /^##\s*(?:현재 골|Current Goal)\s*$/,
  current: /^##\s*(?:현재 마일스톤|Current Milestone)\s*$/,
  done: /^##\s*(?:완료|Completed)\s*$/,
  failed: /^##\s*(?:실패 시도|Failed Attempts)\s*$/,
  validation: /^##\s*(?:마지막 검증 결과|Last Validation)\s*$/,
  scope: /^\s*[-*]\s*(?:범위(?:\s*\(Scope\))?|Scope)\s*[:：]\s*(.+)$/i,
  doneWhen: /^\s*[-*]\s*(?:완료 조건|Completion|Done when)\s*[:：]\s*(.+)$/i,
  purpose: /^\s*[-*]\s*(?:목적|Purpose|Why)\s*[:：]\s*(.+)$/i,
  planGoal: /^##\s*(?:목표|Goal)\s*$/,
  planTitle: /^#\s+(.+?)\s*$/,
  asks: /^##\s*(?:부탁|Requests)\s*$/,
  checks: /^##\s*(?:사람 확인 항목|Human Checks)\s*$/,
  // 모르는 표시(`[~]` 미룸, 작업 번호가 붙은 `[보류]` 등)가 붙은 일도 안 끝난 일로 읽는다. 빼 버리면 남은 일이 있는데 다 끝났다고 하게 된다.
  // 하지 않기로 한 일(`[취소] M1-T2: …`)과 번호 뒤에 쌍점이 없는 메모(`[참고] M1-T1 결과는 …`)는 일로 세지 않는다.
  // 뺄지 아직 묻는 표시(`[취소 여부 확인 필요]`)와, 쌍점이 없어도 남은 일이 분명한 표시(`[보류] M1-T2 …`)는 센다
  checkbox: /^\s*(?:[-*+]|\d+[.)])\s*\[\s*([xX✓>!~?/*-]?|(?!(?:취소|제외|폐기|불필요|생략|[Nn]\/[Aa]|[Ss]kip|[Dd]rop|[Cc]ancel)(?!할지|할까|한지|\s*(?:여부|대기|예정|검토|요청|가능\s*\?|pending|\?)))[^[\]]{1,40}(?=\]\s*\**M\d+[a-z]?-T\d+\**\s*[:：])|(?:보류|대기|진행|중단|막힘|[Bb]locked|WIP|[Pp]ending|[Oo]n hold)[^[\]]{0,30}(?=\]\s*\**M\d+[a-z]?-T\d))\s*\]\s*(?:\**(M\d+[a-z]?-T\d+)\**\s*[:：]\s*)?(.+?)\s*$/,
  // 골잡이가 새로 만든 골은 "마일스톤 1 시작 전"이라고 적는다. 이름이 나왔어도 하는 중이 아니다
  notYet: /시작\s*전|시작하지\s*않|not\s+(?:yet\s+)?started|before\s+(?:the\s+)?start|開始前|未開始|未开始|尚未开始/i,
  waitWords: /대기|동석|사람\s*(?:측정|확인|판단|증거)|blocked|waiting|on hold|needs? (?:human|user)/i,
}

const MARK: Record<string, TaskState> = { '>': 'doing', x: 'done', X: 'done', '✓': 'done', '!': 'waiting' }
// 네 가지 밖의 표시는 끝났다는 뜻이 분명할 때만 끝난 일이다. `[완료 12/31]`과 `[v]`는 끝난 일이고 `[완료 대기]`와 `[완료 80%]`는 아니다
const ENDED = /^(?:(?:완료|끝|통과|done|complete|済|✅|✔|☑)(?!.*(?:(?<![오이안사운버완충발회])전(?!체|부|송|달|화|환|용|문|기|산|략)|예정|대기|안\s*[됨됐돼끝함했]|않|못|아님|아직|중(?!요)|필요|남[은음았](?!\s*(?:일|작업|것|게|문제)?[이은도]?\s*없)|\?|(?<!100\s?)%|\bnot\b|\bno\b(?!\s+(?:issues?|errors?|problems?|follow))|pending))|(?:v|o|ok)$)/i
const stateOf = (mark = ''): TaskState => MARK[mark] ?? (ENDED.test(mark) ? 'done' : 'todo')

// 기록에 섞인 색 코드와 제어 문자, 눈에 보이지 않는 글자를 뺀다. 화면이 통째로 비거나, 화면에 안 보이는 말이 사람의 답에 실려 나가지 않게
const printable = (s: string) => s.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b\n]*(?:\x07|\x1b\\)?/g, '').replace(/\r(?!\n)/g, '\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b\u202a-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e0fff}]|[\ufe00-\ufe0f]{2,}/gu, '')

// 코드 펜스마다 여는 줄 번호 → 닫는 줄 번호. 한 줄에서 열고 닫은 ```는 펜스가 아니고, 닫지 않은 펜스는 없는 것으로 본다(뒤에 적힌 부탁과 막힘 줄이 통째로 사라지지 않게)
function fences(lines: string[]): Map<number, number> {
  const out = new Map<number, number>()
  for (let i = 0; i < lines.length; i++) {
    const open = lines[i]!.match(/^\s*(?:(`{3,})[^`]*|(~{3,}).*)$/)
    const mark = open?.[1] ?? open?.[2]
    const end = mark ? lines.findIndex((l, j) => j > i && l.trim().startsWith(mark) && !/[^`~\s]/.test(l)) : -1
    if (end >= 0) { out.set(i, end); i = end }
  }
  return out
}

// 코드 펜스 밖의 줄. keep이면 부탁에 딸린 펜스(방법 칸의 명령)의 줄은 `명령`으로 바꿔 남긴다: 들여 썼거나, 들여 쓴 줄 바로 다음에 나온 것이다.
// 그 밖에 맨 앞에서 시작하는 펜스와 부탁 묶음이 든 펜스는 견본이라 건너뛴다
function outsideFences(text: string, keep = false): string[] {
  const lines = text.split(/\r?\n/)
  const blocks = fences(lines)
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const end = blocks.get(i)
    if (end === undefined) { out.push(lines[i]!); continue }
    const inside = lines.slice(i + 1, end).filter(l => l.trim())
    if (keep && (/^\s/.test(lines[i]!) || (/^\s+\S/.test(out.filter(l => l.trim()).pop() ?? '') && !inside.some(l => ASK_HEAD.test(l))))) out.push(...inside.map(l => `    \`${l.trim()}\``))
    i = end
  }
  return out
}

function section(md: string, head: RegExp): string {
  const lines = md.split(/\r?\n/)
  const i = lines.findIndex(l => head.test(l))
  if (i < 0) return ''
  const out: string[] = []
  for (const l of lines.slice(i + 1)) {
    if (/^##\s/.test(l)) break
    out.push(l)
  }
  return out.join('\n').trim()
}

function clean(s: string): string {
  return s.replace(/\{.*?\}/g, '').replace(/\*\*/g, '').replace(/`/g, '').trim()
}

// 명시 표기(M2, 마일스톤 2)만 인정한다
function mentionsId(text: string, id: string): boolean {
  return new RegExp(`(^|[^0-9A-Za-z])M${id}(?![0-9a-z])`).test(text)
    || new RegExp(`(마일스톤|Milestone)\\s*${id}(?![0-9a-z])`, 'i').test(text)
}

// 괄호 밖의 쉼표로만 자른다: "A(x, y), B" → ["A(x, y)", "B"]
function splitTopLevel(s: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of s) {
    if ('([{（「'.includes(ch)) depth++
    if (')]}）」'.includes(ch)) depth = Math.max(0, depth - 1)
    if ((ch === ',' || ch === '，') && depth === 0) { out.push(cur); cur = ''; continue }
    cur += ch
  }
  out.push(cur)
  return out.map(clean).filter(x => x.length > 0)
}

type Head = { id: string; name: string; line: number; kind: 'canonical' | 'foreign' | 'loose'; tableScope?: string }

// 제목 아래(다음 ## 전)에 그 번호의 작업 줄이 있는가
function ownsTask(lines: string[], at: number, id: string): boolean {
  for (const l of lines.slice(at + 1)) {
    if (/^##\s/.test(l)) return false
    if (l.match(H.checkbox)?.[2]?.startsWith(`M${id}-T`)) return true
  }
  return false
}

// 모든 줄에서 canonical·loose 마일스톤 헤딩을 함께 수집 (혼합형 PLAN 대응)
function collectHeads(lines: string[]): Head[] {
  const heads: Head[] = []
  lines.forEach((l, i) => {
    const c = l.match(H.milestone)
    if (c) { heads.push({ id: c[1], name: clean(c[2]), line: i, kind: 'canonical' }); return }
    const f = l.match(H.foreign)
    if (f && ownsTask(lines, i, f[1]!)) { heads.push({ id: f[1]!, name: clean(f[2]!), line: i, kind: 'foreign' }); return }
    if (H.checkbox.test(l)) return
    for (const re of H.loose) {
      const m = l.match(re)
      if (!m) continue
      const cells = l.trim().startsWith('|') ? l.split('|').map(x => x.trim()) : []
      heads.push({ id: m[1], name: clean(m[2]), line: i, kind: 'loose', tableScope: cells.length > 3 ? cells[2] : undefined })
      return
    }
  })
  // 같은 ID가 여러 번이면 canonical 우선, 그다음 먼저 나온 것
  const byId = new Map<string, Head>()
  for (const h of heads) {
    const prev = byId.get(h.id)
    if (!prev || (prev.kind === 'loose' && h.kind !== 'loose')) byId.set(h.id, h)
  }
  return [...byId.values()].sort((a, b) => a.line - b.line)
}

// 헤딩 다음 줄부터 다음 마일스톤 헤딩 또는 다음 ## 헤딩 직전까지
function bodyOf(lines: string[], h: Head, heads: Head[]): string[] {
  if (h.tableScope !== undefined) return []
  const starts = new Set(heads.map(x => x.line))
  const out: string[] = []
  for (let i = h.line + 1; i < lines.length; i++) {
    if (starts.has(i) || /^##\s/.test(lines[i])) break
    out.push(lines[i])
  }
  return out
}

// 단계의 한 부분만 적은 기록: 작업 하나("- M2-T1: …")이거나, 단계 번호 바로 뒤에 일부·진행이라고 적었다. "진행 보드"처럼 그 말로 시작하는 단계의 이름이면 아니다
const PART = /^[-*]\s+\**(?:M\d+[a-z]?-T\d|(?:M|마일스톤\s*|Milestone\s*)\d+[a-z]?\**\s*(?:일부|진행|part|in progress))/i
const partOf = (l: string, m: { name: string }) => PART.test(l) && !(m.name && clean(l).replace(/^[-*]\s+(?:M|마일스톤\s*|Milestone\s*)\d+[a-z]?\s*/i, '').startsWith(m.name))

// PROGRESS 완료 섹션에서 그 마일스톤을 가리키는 최상위 bullet과 하위 항목. part는 그 단계의 일 하나라도 적혀 있는가
function doneEntry(doneText: string, m: { id: string; name: string }): { hit: boolean; part: boolean; sub: string[] } {
  const lines = doneText.split(/\r?\n/)
  const part = lines.some(l => partOf(l, m) && mentionsId(l, m.id))
  const i = lines.findIndex(l => {
    if (!/^[-*]\s/.test(l) || partOf(l, m)) return false
    if (mentionsId(l, m.id)) return true
    const head = clean(l.replace(/^[-*]\s+/, ''))
    return m.name.length >= 2 && head.startsWith(m.name)
  })
  if (i < 0) return { hit: false, part, sub: [] }
  const sub: string[] = []
  for (const l of lines.slice(i + 1)) {
    if (/^[-*]\s/.test(l)) break
    const s = l.match(/^\s{2,}[-*]\s+(.+)$/)
    if (s) sub.push(clean(s[1]))
  }
  return { hit: true, part, sub }
}

// "현재 마일스톤" 산문에서 그 마일스톤 ID가 나온 구간만 잘라 본다
function currentClause(currentText: string, id: string): string {
  const parts = currentText.split(/(?=(?:^|[^0-9A-Za-z])M\d+[a-z]?(?![0-9a-z]))|(?=(?:마일스톤|Milestone)\s*\d)|[.。]\s/i)
  return parts.filter(p => mentionsId(p, id)).join(' ')
}

function firstMeaningful(text: string): string {
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim()
    if (!l) continue
    if (/^(```|~~~)/.test(l)) continue
    if (/^\|?\s*:?-{3,}/.test(l)) continue
    return clean(l.replace(/^[-*]\s*/, ''))
  }
  return ''
}

// 첫 문단의 첫 문장. 줄을 넘겨 쓴 문단은 이어 붙이고, 괄호 안과 짧은 약어(e.g. vs.) 뒤의 마침표에서는 끊지 않는다
function firstSentence(text: string): string {
  const para: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim()
    if (!para.length && (!l || /^(?:```|~~~|#|<!--|\|?\s*:?-{3,})/.test(l))) continue
    if (para.length && (!l || /^(?:[-*>|#]|\d+[.)]\s|```|~~~)/.test(l))) break
    para.push(l.replace(/^(?:[-*>]|\d+[.)])\s+/, ''))
  }
  const s = clean(para.join(' '))
  for (const m of s.matchAll(/[.!?](?=\s|$)|[。！？]/g)) {
    const said = s.slice(0, m.index)
    if ((said.match(/[(（[]/g) ?? []).length <= (said.match(/[)）\]]/g) ?? []).length && !/(?:^|[\s(])[A-Za-z.]{1,3}$/.test(said)) return s.slice(0, m.index + 1)
  }
  return s
}

// 다 되면 어떻게 되는가. PLAN.md의 목표를 먼저 본다: PROGRESS.md의 "현재 골"에는 "(시작 전)"이나 "1단계 완료" 같은 진행 메모를 적어 두는 골이 많다
function goalText(plan: string, progress: string, foreign: boolean): string {
  const now = firstMeaningful(section(progress, H.goal))
  return firstSentence(section(plan, H.planGoal)) || (/^\(.*\)$/.test(now) ? '' : now) || (foreign ? firstSentence(section(plan, /^##\s/)) : '') // 다른 언어로 적힌 틀은 첫 절이 목표다
}

// PLAN.md 제목에서 "PLAN —" 같은 머리를 뗀 이름. 제목이 없으면 골 폴더(이름이 PRD·goal이면 그 위) 이름
function planName(lines: string[], dir: string): string {
  const title = lines.map(l => l.match(H.planTitle)).find(Boolean)?.[1] ?? ''
  const name = clean(title).replace(/^(?:PLAN|(?:골 )?(?:실행 )?계획)\s*(?:[—–:：-]\s*|$)/i, '')
  const parts = dir.split('/').filter(Boolean)
  return name || parts.filter(x => !/^(?:prd|goal|docs|\d+-planning)$/i.test(x)).pop() || parts.pop() || ''
}

const ALL_DONE = /(?:전체|모두)\s*완료|all\s+(?:milestones\s+)?(?:complete|done)/i
// "모두 완료"라는 말이 있어도 끝나지 않았다는 글: "전체 완료까지 한 단계", "아직 모두 완료 전", "구현 모두 완료, 실기기 확인 대기"
const NOT_ALL = /(?:전체|모두)\s*완료\s*(?:까지|전(?!체)|아님|가\s*아|되지|하지|하려면|하면|조건)|(?:아직|빼고|제외하고|나머지는?)\s*(?:전체|모두)\s*완료|(?:not|almost|nearly)\s+all|all\s+(?:milestones\s+)?(?:complete|done)\s+(?:except|but)/i
const AWAITS = /(?:확인|측정|승인|결정|판단|답)\s*(?:을|를)?\s*(?:대기|기다)|waiting for|pending approval/i

// "모두 완료"가 골 전체를 말하는가. 앞에 단계 번호가 있으면(한 단계 이야기이면) 그 번호들이 골의 단계 전부일 때만 그렇다
function claimsAllDone(text: string, ids: string[]): boolean {
  return text.split(/[.。;；\n]/).some(s => {
    const at = s.search(ALL_DONE)
    if (at < 0 || NOT_ALL.test(s)) return false
    const before = s.slice(0, at)
    const spans = [...before.matchAll(/(?:M|마일스톤\s*|Milestone\s*)(\d+)\s*[~–-]\s*(?:M|마일스톤\s*|Milestone\s*)?(\d+)/gi)]
    const said = ids.filter(id => mentionsId(before, id) || spans.some(m => Number(m[1]) <= parseInt(id) && parseInt(id) <= Number(m[2])))
    return said.length === 0 ? !/진행\s*중|in progress/i.test(text) && !AWAITS.test(text) : said.length === ids.length
  })
}

// 다음 차례로만 말한 단계("다음: 마일스톤 3")는 지금 단계가 아니다
const NEXT_UP = /(?:다음|next)\s*(?:단계|차례)?\s*(?:은|는)?\s*[:：(]?\s*(?:마일스톤|Milestone|M)\s*\d+[a-z]?/gi

// 뒤로 미룬 일을 적는 절의 제목. 단계처럼 번호로 시작하면("3단계: 범위 밖 질문 거절하기") 단계다
const LATER = /미룬|미룸|다음\s*골(?!목)|범위\s*밖|백로그|deferred|out of scope|next goal|backlog|future work|^##\s*(?:나중에|후속\s*(?:작업|과제|일|골)|later\b)/i
const STEPLIKE = /^##\s*(?:제?\s*\d+\s*단계|\d+[.)]\s|(?:단계|phase|step|stage)\s*\d)/i
// 번호가 붙었어도 미룬 일이라는 말뿐인 제목("5. 다음 골로 미룬 일", "6. 범위 밖")은 단계가 아니다
const BARE = /^##\s*\d+[.)]\s*(?:다음\s*골(?:로|에서|에)?(?:\s*(?:미룬|할)\s*(?:일|작업|것))?|미룬\s*(?:일|작업|것)|나중에\s*할\s*(?:일|작업|것)|후속\s*작업|범위\s*밖|백로그|out of scope|deferred|next goal|backlog|future work|later)\s*(?:\([^)]*\))?\s*$/i
// 작업 번호가 붙은 안 끝난 줄인가. 읽지 못하는 번호 모양(`M1.2-T3`)이나 쌍점 없는 줄도 본다
const openRow = (l: string): boolean => {
  const m = l.match(H.checkbox)
  return m?.[2] ? stateOf(m[1]) !== 'done' : /^\s*(?:[-*+]|\d+[.)])\s*\[[^\]xX✓✅✔☑]\]\s*\**M[\w.]+-T\d/.test(l)
}

export function parseBoard(dir: string, planText: string, progressText: string): Board {
  const progress = printable(progressText)
  const lines = printable(planText).split(/\r?\n/)
  const heads = collectHeads(lines)
  const read = new Set(heads.map(h => h.id))
  const at = new Set(heads.map(h => h.line))
  const sample = new Set<number>() // 표시법을 보여 주는 견본(코드 펜스)의 줄은 일이 아니다. 파일을 통째로 감싼 펜스는 견본이 아니다
  const solid = lines.flatMap((l, i) => (l.trim() ? [i] : []))
  for (const [from, to] of fences(lines)) if (from > solid[0]! || to < solid[solid.length - 1]!) for (let i = from; i <= to; i++) sample.add(i)
  // 번호 모양이 낯설거나 같은 번호가 되풀이된 제목은 아래에 안 끝난 일이 있을 때만 알린다
  const openUnder = (i: number) => { for (let j = i + 1; j < lines.length && !/^##\s/.test(lines[j]!); j++) { const m = sample.has(j) ? null : lines[j]!.match(H.checkbox); if (m && stateOf(m[1]) !== 'done') return true } return false }
  // 어느 단계에도 들지 않은 안 끝난 일(작업 번호가 붙은 것)이 있으면 그 위의 ## 제목도 못 읽은 단계다. 뒤로 미룬 일을 적은 절은 아니다
  const inStep = new Set(heads.flatMap(h => bodyOf(lines, h, heads).map((_, k) => h.line + 1 + k)))
  const strayUnder = (i: number) => { if (BARE.test(lines[i]!) || (LATER.test(lines[i]!) && !STEPLIKE.test(lines[i]!))) return false; for (let j = i + 1; j < lines.length && !/^##\s/.test(lines[j]!); j++) if (!inStep.has(j) && !sample.has(j) && openRow(lines[j]!)) return true; return false }
  const unread = lines.filter((l, i) => {
    const n = l.match(H.numbered)
    return !at.has(i) && ((n && !read.has(n[1]!)) || (/^##\s.*(?:마일스톤|Milestone)\s*#?\d/i.test(l) && openUnder(i)) || (/^##\s/.test(l) && strayUnder(i)))
  }).map(l => clean(l.replace(/^##\s*/, '')))
  // 한 단계의 작업 줄. 견본의 줄은 견본 밖에 작업이 따로 있을 때만 뺀다(작업 목록을 펜스로 감싸 적은 골도 있다). 번호가 견본 밖의 작업에 바로 이어지면 견본이 아니라 작업이다
  const rowsOf = (h: Head): RegExpMatchArray[] => {
    const rows = bodyOf(lines, h, heads).flatMap((l, k) => { const m = l.match(H.checkbox); return m ? [{ m, shown: sample.has(h.line + 1 + k) }] : [] })
    const no = (x: { m: RegExpMatchArray }) => (x.m[2]?.startsWith(`M${h.id}-T`) ? Number(x.m[2].split('-T')[1]) : 0)
    const told = new Set(rows.filter(x => !x.shown).map(no))
    return (rows.some(x => !x.shown) ? rows.filter(x => { const n = no(x); if (!x.shown) return true; if (!n || told.has(n) || !(n === 1 || told.has(n - 1))) return false; told.add(n); return true }) : rows).map(x => x.m)
  }
  // 하다 만 단계가 있으면 그것이 지금 단계다. "현재 마일스톤" 글은 단계와 단계 사이일 때만 쓴다
  const halfway = heads.some(h => {
    const marks = rowsOf(h).map(m => stateOf(m[1]))
    return marks.some(x => x !== 'todo') && marks.some(x => x !== 'done')
  })
  const doneText = section(progress, H.done)
  const currentText = section(progress, H.current).replace(NEXT_UP, '')
  const saysAllDone = claimsAllDone(currentText, heads.map(h => h.id))
  const mismatch: string[] = []
  const unlogged: string[] = []

  const milestones: Milestone[] = heads.map(h => {
    const body = bodyOf(lines, h, heads)
    const doneWhen = clean(body.map(l => l.match(H.doneWhen)).find(Boolean)?.[1] ?? '')
    const purpose = clean(body.map(l => l.match(h.kind === 'foreign' ? H.labelled : H.purpose)).find(Boolean)?.[1] ?? '') // 틀의 첫 칸이 목적이다
    const scope = clean(body.map(l => l.match(H.scope)).find(Boolean)?.[1] ?? h.tableScope ?? '')
    const boxes = rowsOf(h)
    const entry = doneEntry(doneText, h)
    const clause = currentClause(currentText, h.id)
    const progressDone = saysAllDone || entry.hit || (ALL_DONE.test(clause) && !NOT_ALL.test(clause) && !/M\d+[a-z]?-T\d|진행\s*중|대기|남았|남음|in progress|waiting|remaining/i.test(clause))
    const progressCurrent = mentionsId(currentText, h.id) && !H.notYet.test(clause)
    const clauseWaiting = progressCurrent && H.waitWords.test(clause)

    if (boxes.length) {
      const tasks: Task[] = boxes.map(b => ({ id: b[2], text: clean(b[3]), state: stateOf(b[1]), inferred: false }))
      const all = tasks.every(t => t.state === 'done')
      const started = tasks.some(t => t.state !== 'todo')
      const status = all ? 'done' : started || (progressCurrent && !halfway) ? 'current' : 'todo'
      if (progressDone && !all) mismatch.push(`「${h.name}」 단계는 끝났다고 적혀 있는데 안 끝난 일이 ${tasks.filter(t => t.state !== 'done').length}개 있습니다. 어느 쪽이 맞는지 대화에 물어봐 주세요.`)
      if (all && !progressDone && !entry.part && doneText) unlogged.push(h.name)
      return { id: h.id, name: h.name, status, waiting: tasks.some(t => t.state === 'waiting'), tasks, purpose, scope, doneWhen, source: 'checklist' }
    }

    const status = progressDone ? 'done' : progressCurrent ? 'current' : 'todo'
    const legacyState: TaskState = status === 'done' ? 'done' : status === 'current' ? (clauseWaiting ? 'waiting' : 'doing') : 'todo'
    const texts = status === 'done' && entry.sub.length
      ? entry.sub
      : splitTopLevel(body.map(l => l.match(H.scope)).find(Boolean)?.[1] ?? h.tableScope ?? '')
    const tasks: Task[] = texts.map(text => ({ text, state: legacyState, inferred: true }))
    return { id: h.id, name: h.name, status, waiting: legacyState === 'waiting', tasks, purpose, scope, doneWhen, source: 'legacy' }
  })

  const failedText = section(progress, H.failed)
  const failed = failedText.split(/\r?\n/).filter(l => /^\s*([-*]|\d+\.)\s+\S/.test(l) && !/^\s*[-*]\s*\(?없음\)?\s*$/.test(l)).length
  const asks = parseAsks(progress)
  const b: Board = {
    dir,
    name: planName(lines, dir),
    goal: goalText(lines.join('\n'), progress, heads.some(h => h.kind === 'foreign')),
    milestones,
    unread,
    failed,
    lastValidation: firstMeaningful(section(progress, H.validation)),
    allDone: false,
    mismatch,
    unlogged,
    asks,
    blocks: parseBlocks(progress).filter(r => askState(r, asks) === null),
    checks: [],
    goalCommand: false,
    blank: !progress.trim(),
  }
  b.allDone = isAllDone(b)
  return b
}

/** 골 폴더에서 읽은 글. 없는 파일은 비워 둔다. loop는 loopFor의 결과다 */
export type Files = { plan: string; progress: string; validation?: string; acceptance?: string; goalCommand?: string; loop?: Loop | null }

// 보드 한 장. 패널과 웹이 파일만 읽어 여기로 넘긴다
export function readBoard(dir: string, f: Files): Board {
  const b = parseBoard(dir, f.plan, f.progress)
  if (f.loop) b.loop = f.loop
  b.checks = parseChecks(f.validation ?? '')
  b.goalCommand = /^\s*\/goal\s+\S/m.test(f.goalCommand ?? '')
  // acceptance.json: 없으면 아무것도 안 붙이고, 못 읽는 형식이면 경고 표시만 붙인다. 빈 목록은 셀 기준이 없는 것이다(하나뿐인 기준을 사람이 뺐다)
  if (f.acceptance !== undefined && !/^\ufeff?\s*\[\s*\]\s*$/.test(f.acceptance)) {
    const a = parseAcceptance(f.acceptance)
    if (a) b.acceptance = a
    else b.acceptanceInvalid = true
  }
  b.allDone = isAllDone(b)
  return b
}

const stepsDone = (b: Board) => b.milestones.length > 0 && b.milestones.every(m => m.status === 'done')

// 단계가 모두 끝났고, 못 읽은 단계 제목도 답할 부탁도 살아 있는 기록도 남은 확인도 없을 때만 전체 완료다
function isAllDone(b: Board): boolean {
  return stepsDone(b) && openAsks(b).length === 0 && records(b).length === 0 && musts(b).length === 0 && leftover(b) === ''
}

// 단계는 모두 끝났는데 골이 끝났다고 말할 수 없는 까닭. 없으면 빈 문자열
export function leftover(b: Board): string {
  if (!stepsDone(b)) return ''
  if (b.unread.length) return '읽지 못한 단계가 있어 다 끝났는지는 알 수 없습니다.'
  if (b.acceptanceInvalid) return '완료 기준을 읽지 못해 다 끝났는지는 알 수 없습니다.'
  const a = b.acceptance
  if (a && a.passed < a.total) return `완료 기준 ${a.total}개 중 ${a.total - a.passed}개가 아직 통과하지 못했습니다.`
  // 도는 중이거나 답을 기다리거나 도중에 멈춘 루프. 멈췄어도 마지막 검증이 모두 통과했으면 끝난 것으로 본다
  const l = b.loop
  return l && l.status !== 'done' && !(l.status === 'stopped' && l.total && l.passed === l.total) ? '마지막 확인이 아직 끝나지 않았습니다.' : ''
}

export const openAsks = (b: Board): Ask[] => b.asks.filter(a => a.open)

// 답할 부탁이 둘 이상이면 앞에 붙이는 번호. 화면에서 센 순서가 아니라 기록에 적힌 번호(Q3 → "3. ")라 대화에서 "3번"이라고 해도 통한다
export const askNo = (b: Board, a: Ask): string => (openAsks(b).length > 1 ? `${a.id.slice(1)}. ` : '')

// 사람 확인 항목이 끝났는가. 항목 번호로 물은 부탁(`Q2 · H1`)이 풀렸으면 그 줄을 안 고쳤어도 끝난 것이다
const checked = (b: Board, c: Check) => c.done || (!!c.id && b.asks.some(a => !a.open && a.taskId === c.id))

// 사람에게 물을 것이 있는지 글만 보고는 알 수 없는 기록. 내 차례로 세지 않는다
export function records(b: Board): string[] {
  const out = b.blocks.map(r => r || '막혔다는 기록만 있고 사유가 적혀 있지 않습니다')
  const gated = b.loop?.status === 'gate_pending' && askState(b.loop.gateQuestion, b.asks) === null
  const question = b.loop?.gateQuestion ?? ''
  if (gated && question && !out.some(r => r.includes(question) || question.includes(r))) out.push(question) // 막힘 줄과 판정 줄에 같은 사유를 적은 것은 하나다
  if (out.length || openAsks(b).length) return out
  if (gated) return ['판단을 기다린다는 기록만 있고 질문이 적혀 있지 않습니다']
  // 체크리스트의 `[!]`는 작업마다, 글에서 추정한 대기는 단계마다 하나로 센다
  const waiting = b.milestones.filter(m => m.waiting).flatMap(m =>
    m.source === 'checklist' ? m.tasks.filter(t => t.state === 'waiting').map(t => t.text) : [`「${m.name}」 단계가 사람을 기다린다고 적혀 있습니다`])
  return waiting
}

// 단계가 모두 끝난 뒤 사람이 직접 봐야 끝나는 확인. 부탁으로 이미 물은 것은 빼고 센다
export const musts = (b: Board): Check[] => (stepsDone(b) ? b.checks.filter(c => c.blocks && !checked(b, c) && !openAsks(b).some(a => a.taskId === c.id && c.id)) : [])

// ── 멈춘 골이 남기는 글: 부탁(goaljaby 0.12+)과 BLOCKED 줄(0.9+) ─────────────
// PROGRESS.md의 줄 머리 `BLOCKED: 사유`를 모두(굵게·목록 기호 허용, 코드 펜스 안과 `~~`로 그은 줄은 무시)
const NOTHING = /^["“']?\(?(?:해당\s*)?(?:없음|없습니다|none|n\/a|-)\)?["”']?\s*\.?$/i // "없음"이라고만 적은 칸

export function parseBlocks(progress: string): string[] {
  const found: string[] = []
  for (const raw of outsideFences(progress)) {
    const m = raw.replace(/\*\*|__|`/g, '').match(/^\s*(?:[-*>]\s+)?BLOCKED\s*[:：]\s*(.*)$/)
    const why = m?.[1]?.trim()
    if (why !== undefined && !/^~~.*~~$/.test(why) && !NOTHING.test(why)) found.push(why)
  }
  return found
}

// 막힘 줄이나 루프 질문이 부탁 번호(Q1)로 시작하면 그 부탁의 상태를 따른다. 뒤에 나온 번호는 지난 답을 말한 것일 수 있어 세지 않는다. 없으면 null
function askState(text: string, asks: Ask[]): 'open' | 'done' | null {
  const ids: string[] = text.match(/^\s*[[(]?(?:Q\d+(?=$|[^0-9A-Za-z가-힣]|(?:와|과|은|는|이|가|을|를|의|에|도)(?![가-힣]))(?:와|과)?[\s,·&/:\])]*)+/)?.[0].match(/Q\d+/g) ?? []
  const hit = asks.filter(a => ids.includes(a.id))
  if (hit.some(a => a.open)) return 'open'
  // "Q1 답대로 바꿨지만 결제가 거절됐다"는 답을 받은 뒤에 새로 멈춘 것이다
  return hit.length === 0 || /^\s*[[(]?Q\d+[\s\])]*(?:의\s*)?답(?:변)?(?:대로|으로|을?\s*받(?:았|고|은|아서))|^\s*Q\d+\s+(?:is\s+|was\s+)?answered/i.test(text) ? null : 'done'
}

const ASK_HEAD = /^\s{0,3}[-*]\s*\[([ xX✓>!~?/*-])\]\s*\**(Q\d+)\**(?!\d)\s*(.*)$/
const ASK_FIELD: [RegExp, string][] = [
  [/^(?:부탁|Request)$/i, 'text'], [/^(?:이유|Why)$/i, 'why'], [/^(?:방법|How)$/i, 'how'], [/^(?:답|Answers?)$/i, 'answers'],
  [/^(?:주의|Caution)$/i, 'caution'], [/^(?:확인|Check)$/i, 'check'], [/^(?:원문|Raw)$/i, 'raw'], [/^(?:결과|Result)$/i, 'result'],
]
const plain = (s: string) => s.replace(/\*\*/g, '').trim()

export function parseAsks(progress: string): Ask[] {
  type Raw = { mark: string; id: string; head: string; inside: boolean; f: Record<string, string>; items: string[]; last: string; indent: number }
  const found: Raw[] = []
  let cur: Raw | null = null
  let inside = false
  for (const line of outsideFences(progress, true)) {
    if (/^#{1,6}\s/.test(line)) { cur = null; inside = H.asks.test(line); continue }
    const h = line.match(ASK_HEAD)
    if (h) {
      const [, mark = '', id = '', head = ''] = h
      const raw: Raw = { mark, id, head, inside, f: {}, items: [], last: '', indent: 0 }
      found.push(raw)
      cur = raw
      continue
    }
    if (!cur || !line.trim()) continue
    if (!/^\s/.test(line)) { cur = null; continue } // 들여쓰지 않은 줄이 나오면 그 부탁은 끝났다
    const [, name = '', value = ''] = line.match(/^\s+[-*]\s+\**([^:：*]+?)\**\s*[:：]\**\s*(.*)$/) ?? []
    const key = ASK_FIELD.find(([re]) => re.test(name.trim()))?.[1]
    const indent = line.search(/\S/)
    if (key) { // 같은 칸을 두 번 적었으면 이어 붙인다
      cur.f[key] = cur.f[key] ? `${cur.f[key]}${key === 'answers' ? ' | ' : ' '}${value.trim()}` : value.trim()
      cur.last = key; cur.indent = indent
      continue
    }
    if (name && cur.last === 'answers' && cur.f.answers && indent <= cur.indent) { cur.last = ''; continue } // 모르는 칸(`추천: …`)은 답이 아니다
    if (/^(?:answers|caution)$/.test(cur.last) && /^\s+`[^`]+`$/.test(line)) continue // 답이나 주의 칸 아래의 명령과 기록은 그 칸의 글이 아니다
    const text = line.trim().replace(cur.last === 'answers' ? /^(?:[-*]|\d+[.)])\s+/ : /^[-*]\s+/, '') // 방법의 차례 번호는 남긴다
    if (cur.last === 'answers' && /^\s+(?:[-*]|\d+[.)])\s/.test(line)) cur.items.push(text) // 답을 줄마다 적은 경우
    else if (cur.last) cur.f[cur.last] = `${cur.f[cur.last]} ${text}`.trim() // 줄이 넘어간 경우
  }
  return found.flatMap(r => {
    // `Q1`은 분기 이름일 수도 있다. 부탁 절 안이거나 `부탁:` 칸이 있을 때만 부탁으로 본다
    if (!r.inside && !r.f.text) return []
    const parts = r.head.split('·').map(x => x.trim()).filter(Boolean)
    const date = parts.map(x => x.match(/\d{4}-\d{2}-\d{2}/)?.[0]).find(Boolean) ?? ''
    const taskId = parts.map(x => x.match(/^\**(M\w+(?:-T\d+)?|H\d+[a-z]?)\**$/)?.[1]).find(Boolean) ?? ''
    const rest = parts.filter(x => !x.includes(date || '\n') && x !== taskId).join(' ').replace(/^[\s:：.—–-]+/, '')
    const caution = plain(r.f.caution ?? '')
    return [{
      id: r.id,
      open: !/[xX✓]/.test(r.mark),
      taskId,
      date,
      text: plain(r.f.text || rest) || '내용이 적혀 있지 않은 부탁입니다',
      why: plain(r.f.why ?? ''),
      how: plain(r.f.how ?? ''),
      answers: withCaution(distinct([...splitAnswers(r.f.answers ?? ''), ...r.items.map(toAnswer)]), caution),
      caution: NOTHING.test(caution) ? '' : caution,
      unsure: !caution,
    }]
  })
}

// "했어요 (이어서 합니다) | 나중에 할게요 (그대로 남습니다)" → 답 두 개. 괄호 안의 |는 자르지 않는다
function splitAnswers(s: string): Answer[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of s) {
    if ('(（'.includes(ch)) depth++
    if (')）'.includes(ch)) depth = Math.max(0, depth - 1)
    if ('|｜'.includes(ch) && depth === 0) { out.push(cur); cur = ''; continue }
    cur += ch
  }
  out.push(cur)
  return out.map(toAnswer).filter(a => a.label)
}

// 이름이 같은 답이 둘이면 받는 쪽이 어느 것인지 알 수 없다: 괄호까지 이름으로 쓴다
const distinct = (all: Answer[]) => all.map(a => (a.effect && all.some(b => b !== a && b.label === a.label) ? { ...a, label: `${a.label} (${a.effect})`, effect: '' } : a))

// 고르면 생기는 일은 마지막 괄호다. 이름에 든 괄호("배포(시험 서버)")는 이름으로 남긴다
function toAnswer(s: string): Answer {
  const t = plain(s)
  let at = -1
  let depth = 0
  if (/[)）]$/.test(t)) for (let i = 0; i < t.length; i++) {
    if ('(（'.includes(t[i]!) && depth++ === 0) at = i
    if (')）'.includes(t[i]!)) depth = Math.max(0, depth - 1)
  }
  const label = at > 0 ? t.slice(0, at) : ''
  const effect = at > 0 ? t.slice(at + 1, -1) : ''
  const unquote = (x: string) => x.trim().replace(/^["“'](.*)["”']$/, '$1')
  return label.trim() ? { label: unquote(label), effect: effect.trim(), caution: '' } : { label: unquote(plain(s)), effect: '', caution: '' }
}

// 주의 글이 어느 답을 말하는지 확실할 때만 그 답에 붙이고, 조금이라도 애매하면 모든 답에 붙인다. 틀리면 위험한 답이 확인 없이 나간다.
// 확실하다 = ① 문장마다 이름으로 말한 답이 있고(따옴표로 묶었거나 "유료는 …"처럼 문장이 그 이름으로 시작)
// ② 그 밖의 답은 낱말의 첫머리도 글에 나오지 않으며("보내기"와 "보내도") ③ "말고", "둘 다", "지만"이나 "나중에"만처럼 다른 답을 돌려 말하는 말이 없고
// ④ 이름으로 말한 답이 미루거나 그만두는 답뿐이지 않다(그런 답은 위험하지 않으니 나머지 글은 다른 답의 이야기다)
const ROUNDABOUT = new RegExp([
  '아니(?:면|고|거나|라면)|않으면|않는\\s*한|말고|외에|이외|밖에|빼고|빼면|뺀|제외|나머지|지만|반면|[와과]는?\\s*달리|[둘셋]\\s*(?:다|모두|중)|양쪽|(?:어느|어떤|두|다른)\\s*(?:쪽|것|걸|답|경우|방법|가지|선택)|모든\\s*(?:답|경우|방법|선택)|아닌\\s*(?:답|쪽|것|걸|경우|선택)|(?:상관|관계)\\s*없이|어떻게\\s*하(?:든|시든)|무엇이든|뭐든|,\\s*모두\\s|(?:무엇을|뭘|뭐를)\\s*(?:고르|골라|선택)|[첫두세]\\s*번째',
  '(?:(?:고|며|으나),?|,)\\s+(?:[^\\n.!?。]*\\s)?(?!\\S*(?:화|측|표|장|전|라|(?:되돌리|돌려받으|환불받으|되찾으|복구하)려)면[\\s,])[가-힣]+면(?=[\\s,])', // "보관"은 돈이 들고, 지우면 되돌릴 수 없습니다
  '\\b(?:except|unless|other than|apart from|but|only|while|whereas|both|either|unlike|whichever|whatever|regardless|no matter|otherwise|everything else|the rest|(?:any|every) way|(?:any|all|every) (?:answers?|options?|choices?|cases?)|any of|all of (?:them|these|those)|(?:the|all) (?:two|three|four)|do(?:ing)? nothing|not (?:pick|choos|select)\\w*|other (?:answer|option|choice|one)s?|the others?)\\b',
  '以外|限り|どちら|どれ|どの|両方|いずれ|(?:すべて|全て)の(?:答え|場合|選択)|しないと|无论|無論|不管|哪|两[个者种]|兩[個者種]|都无|都無|否则|否則|\\b(?:ambas|ambos|las dos|los dos|cualquiera?|salvo|excepto|pero|solo|a menos)\\b',
].join('|'), 'i')
const HOLDS = /나중|아직|미루|보류|아니|않|그대로|^(?:다음에|취소|그만|멈|거절|안\s|やめ|キャンセル|取消|停)|^(?:cancel|stop|wait|hold)\b|later|not (?:yet|now)|skip|\bno\b|後で|あとで|まだ|いいえ|しない|以后|稍后|暂|不|más tarde|luego/i
function withCaution(answers: Answer[], caution: string): Answer[] {
  if (!caution || NOTHING.test(caution)) return answers
  let left = caution
  // 긴 이름부터 지운다: "공개하지 않기"가 "공개"로도 세어지지 않게
  const named = new Set([...answers].sort((a, b) => b.label.length - a.label.length).filter(a => {
    const label = a.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const hit = new RegExp(`["“”'‘’「『\`]${label}["“”'‘’」』\`]|(?:^|[.!?]\\s+|[。！？]\\s*)${label}(?:(?:은|는|이|가|을|를)(?![가-힣])|\\s*[:：]|\\s*—)`).test(left)
    if (hit) left = left.split(a.label).join('\n')
    return hit
  }))
  const hinted = (a: Answer) => left.includes(a.label) || (a.label.match(/[가-힣]{2,}|[A-Za-z]{3,}|[\u3040-\u30ff\u4e00-\u9fff]{2,}/g) ?? [])
    .some(w => (/[A-Za-z]/.test(w) ? new RegExp(`\\b${w.slice(0, 4)}`, 'i').test(left) : left.includes(w.slice(0, 2))))
  const sure = !ROUNDABOUT.test(left) && !/\n["”'’」』`]?만/.test(left) && [...named].some(a => !HOLDS.test(a.label)) && answers.every(a => named.has(a) || !hinted(a)) && caution.split(/[.!?]\s+|[。！？;；]\s*/).filter(s => /\S/.test(s)).every(s => [...named].some(a => s.includes(a.label)))
  return answers.map(a => (!sure || named.has(a) ? { ...a, caution } : a))
}

// 어느 답의 주의인지 적혀 있지 않아 모든 답에 똑같이 붙은 주의. 화면은 답마다 되풀이하지 않고 카드에 한 번만 보인다. 고를 답이 없는 부탁의 주의도 여기에 보인다
export function commonCaution(a: Ask): string {
  if (a.answers.length === 0) return a.caution
  const first = a.answers[0]?.caution ?? ''
  return a.answers.length > 1 && a.answers.every(x => x.caution === first) ? first : ''
}

// "(완료를 막음)". 전각 괄호나 줄표로 적은 것도 받는다
const BLOCKS = /\s*(?:[(（]\s*(?:완료를\s*막음|blocks\s+completion)[^)）]*[)）]|[—–-]\s*(?:완료를\s*막음|blocks\s+completion)\s*[.。]?\s*$)/i

// VALIDATION.md의 사람 확인 항목. 체크칸이나 H 번호가 있는 줄만 항목이고, 안내 글과 "없음", 범위 밖으로 미룬 것은 건너뛴다
export function parseChecks(validationText: string): Check[] {
  const validation = printable(validationText)
  // 다른 언어로 적힌 골은 절 이름을 알 수 없으니 H 번호가 붙은 체크 줄로 찾는다
  const rows = section(validation, H.checks) || validation.split(/\r?\n/).filter(l => /^\s*[-*]\s*\[[ xX✓>!~?/*-]\]\s*\**H\d/.test(l)).join('\n')
  return rows.split('\n').flatMap(l => {
    const m = l.match(/^\s*[-*]\s*(?:\[([ xX✓>!~?/*-])\]\s*)?(?:\**(H\d+[a-z]?)\**(?:\s*[:：.—–-])?\s+)?(.+?)\s*$/)
    if (!m || (m[1] === undefined && !m[2])) return []
    const said = m[3] ?? ''
    const blocks = BLOCKS.test(said)
    const text = clean(said.replace(BLOCKS, '').replace(/\((?:완료를 막지 않음|does not block completion)\)/gi, ''))
    return !text || /^\(?(?:없음|none)\)?\.?$/i.test(text) || /^(?:범위 밖으로 미룸|deferred|out of scope)/i.test(text) ? [] : [{ id: m[2] ?? '', text, done: /[xX✓]/.test(m[1] ?? ''), blocks }]
  })
}

// 읽을 수 없는 JSON·배열이 아님·빈 배열이면 null(조용히 무시). passes가 true인 항목만 통과로 센다
export function parseAcceptance(text: string): { passed: number; total: number } | null {
  try {
    const data = JSON.parse(text.replace(/^\ufeff/, '')) // 윈도 도구가 맨 앞에 붙이는 안 보이는 표시
    if (!Array.isArray(data) || data.length === 0) return null
    return { passed: data.filter(x => x && typeof x === 'object' && x.passes === true).length, total: data.length }
  } catch {
    return null
  }
}

// "완료 기준 3/5 통과". 파일이 없으면 빈 문자열
export function acceptanceLine(b: Board): string {
  return b.acceptance ? `완료 기준 ${b.acceptance.passed}/${b.acceptance.total} 통과` : ''
}

const UNREAD_CRITERIA = '완료 기준을 몇 개 통과했는지 읽지 못했습니다. 대화에 "acceptance.json 파일을 고쳐 줘"라고 적어 주세요.'

// 첫 화면에 띄울 경고: 읽지 못한 단계 제목, 끝났다는데 남은 일이 있는 단계, 단계가 다 끝났는데 읽지 못한 완료 기준. 무엇을 하면 되는지까지 적는다
export function warnings(b: Board): string[] {
  const lost = b.unread.length ? `읽지 못한 단계가 ${b.unread.length}개 있습니다: ${b.unread.join(', ')}.` : b.milestones.length ? '' : '단계를 하나도 찾지 못했습니다.'
  const fix = `PLAN.md 단계 제목을 '## 마일스톤 1: 이름' 모양으로 고쳐 줘${b.unread.length ? ". 단계가 아닌 제목이면 '마일스톤'이라는 말과 그 아래 작업 번호(M3-T1 같은 것)를 빼 줘" : ''}`
  return [...(lost ? [`${lost} 대화에 "${fix}"라고 적어 주세요.`] : []), ...b.mismatch, ...(b.acceptanceInvalid && stepsDone(b) ? [UNREAD_CRITERIA] : [])]
}

// 작업판에만 더 띄우는 것
export function notes(b: Board): string[] {
  return [
    ...(b.unlogged.length ? [`일은 모두 끝났는데 끝났다는 기록이 아직 없는 단계: ${b.unlogged.join(', ')}. 하실 일은 없습니다.`] : []),
    ...(b.acceptanceInvalid && !stepsDone(b) ? [UNREAD_CRITERIA] : []),
  ]
}

export function counts(b: Board) {
  const tasks = b.milestones.flatMap(m => m.tasks)
  return {
    msDone: b.milestones.filter(m => m.status === 'done').length,
    current: b.milestones.filter(m => m.status === 'current'),
    taskDone: tasks.filter(t => t.state === 'done').length,
    taskTotal: tasks.length,
  }
}

// ── 첫머리: 센 숫자만 말한다. "거의 다 됐습니다" 같은 어림말은 쓰지 않는다 ─────────────
const COUNT = ['', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열']
const many = (n: number) => (COUNT[n] ? `${COUNT[n]} 가지` : `${n}가지`)

export function farLine(b: Board): string {
  const n = b.milestones.length
  const done = counts(b).msDone
  if (n === 0) return '단계를 읽지 못했습니다.'
  if (done === 0) return `${n}단계 중 아직 끝난 단계가 없습니다.`
  if (done === n && b.unread.length === 0) return `${n}단계가 모두 끝났습니다.`
  return `${b.unread.length ? '읽을 수 있는 ' : ''}${n}단계 중 ${done}단계가 끝났습니다.`
}

// 끝난 골에서 사람이 눈으로 봐 주면 좋은 것
export const looks = (b: Board): Check[] => (b.allDone ? b.checks.filter(c => !checked(b, c)) : [])

// 체크리스트가 모두 `[ ]`일 때만. 옛 형식 골은 기록에서 추정한 상태라 시작 전이라고 단정하지 않는다
export const notStarted = (b: Board): boolean => b.milestones.length > 0 && b.milestones.every(m => m.status === 'todo' && m.source === 'checklist')

export function youLine(b: Board): string {
  const asks = openAsks(b).length
  if (asks) return `지금 답하실 부탁이 ${many(asks)} 있습니다.`
  if (records(b).length) return '확인이 필요한 기록이 있습니다.'
  if (musts(b).length) return `직접 보셔야 끝나는 확인이 ${many(musts(b).length)} 있습니다.`
  if (looks(b).length) return `직접 봐 주시면 좋은 것이 ${many(looks(b).length)} 있습니다.`
  if (b.allDone) return '더 하실 일은 없습니다.'
  return leftover(b) || (notStarted(b) ? '아직 시작하지 않았습니다.' : '지금 답하실 부탁은 없습니다.')
}

// 받는 대화가 일하고 있지 않을 때, 대화에 무엇을 적으면 되는지. stale은 기록이 한동안 그대로라는 뜻이다
export function nudge(b: Board, stale: boolean): string {
  if (b.allDone || !b.milestones.length || openAsks(b).length || records(b).length || musts(b).length) return ''
  if (notStarted(b)) return '시작하려면 대화에 "골 시작해 줘"라고 적어 주세요.'
  return stale ? '작업이 멈춰 있을 수 있습니다. 이어서 하려면 대화에 "이어서 해 줘"라고 적어 주세요.' : ''
}

// 지금 단계도 다음 단계도 없을 때 그 자리에 쓰는 말
export function restLine(b: Board): string {
  if (b.allDone) return '더 하실 일은 없습니다.'
  if (!b.milestones.length) return '읽을 수 있는 단계가 없습니다.'
  if (b.unread.length) return '읽을 수 있는 단계는 모두 끝났습니다.'
  return b.acceptanceInvalid ? '단계는 모두 끝났습니다. 골이 끝났는지는 알 수 없습니다.' : '단계는 모두 끝났지만 골은 아직 끝나지 않았습니다.'
}

// 한 줄 요약: "골 5단계 중 3단계 끝 · 내 차례 2". sent는 답을 보내고 확인을 기다리는 부탁 번호
export function summaryLine(b: Board, sent: string[] = []): string {
  const n = b.milestones.length
  const { msDone, current } = counts(b)
  const asks = openAsks(b).filter(a => !sent.includes(a.id)).length
  const rec = records(b).length
  const must = musts(b).length
  const parts = [n === 0 ? '골 단계를 읽지 못함' : b.allDone ? `골 ${n}단계 모두 끝` : `골 ${n}단계 중 ${msDone}단계 끝`]
  if (sent.length) parts.push(`보낸 답 ${sent.length} 확인하는 중`)
  if (asks) parts.push(`${sent.length ? '남은 부탁' : '내 차례'} ${asks}`)
  if (rec) parts.push(`확인할 기록 ${rec}`)
  if (must) parts.push(`직접 볼 확인 ${must}`)
  if (!asks && !rec && !sent.length && current.length) parts.push(`지금 ${current.map(m => m.name).join(', ')}`)
  return parts.join(' · ')
}

// 한 줄 요약 아래에 붙는 줄: 첫 부탁이나 기록. 없으면 빈 문자열
export function noteLine(b: Board, sent: string[] = []): string {
  if (sent.length) return ''
  const asks = openAsks(b)
  const rec = records(b)
  const line = (head: string, all: string[]) => (all[0] === undefined ? '' : `${head}: ${all[0].replace(/\s+/g, ' ')}${all.length > 1 ? ` 외 ${all.length - 1}건` : ''}`)
  return line('내 차례', asks.map(a => a.text)) || line('확인할 기록', rec) || line('직접 볼 확인', musts(b).map(c => c.text))
}

// 마일스톤 한 줄 설명: goaljaby 0.7.2+의 목적 줄, 없으면 범위
export function about(m: Milestone): string {
  return m.purpose || m.scope
}

export type Step = { n: number; name: string; about: string; state: 'done' | 'mine' | 'sent' | 'stopped' | 'now' | 'next'; tag: string; tasks: Task[]; done: number }

// 단계 길: 끝남 · 내 답을 기다림 · 답을 확인하는 중 · 여기서 멈춤 · 지금 여기 · 다음. sent는 답을 보내고 확인을 기다리는 부탁 번호.
// 기록만으로는 지금 누가 일하는 중인지 알 수 없으므로 "하는 중"이라고 하지 않는다
export function steps(b: Board, sent: string[] = []): Step[] {
  const asks = openAsks(b)
  const stop = b.blocks.length > 0 || b.loop?.status === 'gate_pending'
  return b.milestones.map((m, i) => {
    const ids = new Set(m.tasks.map(t => t.id))
    const here = asks.filter(a => (a.taskId ? ids.has(a.taskId) || a.taskId === `M${m.id}` : m.waiting))
    const halted = m.waiting && (stop || !m.tasks.some(t => t.state === 'doing'))
    const state = m.status === 'done' ? 'done' : here.length ? (here.every(a => sent.includes(a.id)) ? 'sent' : 'mine') : halted ? 'stopped' : m.status === 'current' ? 'now' : 'next'
    const tag = { done: '', mine: '내 답을 기다림', sent: '답을 확인하는 중', stopped: '여기서 멈춤', now: '지금 여기', next: '' }[state]
    return { n: i + 1, name: m.name, about: about(m), state, tag, tasks: m.tasks, done: m.tasks.filter(t => t.state === 'done').length } as Step
  })
}

export const dayText = (date: string): string => {
  const m = date.match(/^\d{4}-(\d{2})-(\d{2})$/)
  return m ? `${Number(m[1])}월 ${Number(m[2])}일` : ''
}

const MD_ICON: Record<TaskState, string> = { todo: '⬜', doing: '▶️', done: '✅', waiting: '⏸️' }
const STEP_ICON: Record<Step['state'], string> = { done: '✅', mine: '🟠', sent: '▶️', stopped: '⏸️', now: '▶️', next: '⬜' }

// 채팅 요약(마크다운): 화면과 같은 순서로 첫머리 → 내 차례 → 확인할 기록 → 어디까지 왔나 → 지금 단계의 작업
export function summaryText(b: Board): string {
  const asks = openAsks(b)
  const rec = records(b)
  const must = musts(b)
  const see = looks(b)
  const ask = (a: Ask) => [
    `**${askNo(b, a)}${a.text}**`,
    a.why,
    a.how ? `방법: ${a.how}` : '',
    a.answers.map(x => `- ${x.label}${x.effect ? `: ${x.effect}` : ''}${x.caution ? ` (주의: ${x.caution})` : ''}`).join('\n') || (a.caution ? `주의: ${a.caution}` : ''),
    dayText(a.date) ? `${dayText(a.date)}에 물었습니다.` : '',
  ].filter(Boolean).join('\n\n')
  const path = steps(b).map(s => `${STEP_ICON[s.state]} ${s.n}. ${s.name}${s.tag ? ` (${s.tag})` : ''}`)
  const now = b.milestones.filter(m => m.status === 'current').map(m =>
    [`**M${m.id} ${m.name}의 작업** (${m.tasks.filter(t => t.state === 'done').length}/${m.tasks.length})`, ...m.tasks.map(t => `- ${MD_ICON[t.state]} ${t.id ? `${t.id}: ` : ''}${t.text}`)].join('\n'))
  return [
    `**${farLine(b)} ${youLine(b)}**`,
    ...(asks[0] ? [`**내 차례 ${asks.length}**`, ...asks.map(ask), `이 대화에 ${asks.length > 1 ? `번호와 답을 적어 주시면 됩니다(예: "${askNo(b, asks[0]).replace(/\.\s$/, '')}번은 ${asks[0].answers[0]?.label ?? '네'}").` : '답을 적어 주시면 됩니다.'}`] : []),
    ...(rec.length ? [`**확인이 필요한 기록 ${rec.length}**`, rec.map(r => `> ${r.replace(/\s+/g, ' ')}`).join('\n>\n'), 'AI가 남긴 기록이라 답하실 것이 있는지는 이 글만 보고 알 수 없습니다. "기록 확인해서 쉽게 알려 줘"라고 적어 주시면 확인해 드립니다.'] : []),
    ...(must.length ? [`**직접 보셔야 끝나는 확인 ${must.length}**`, must.map(c => `- ${c.text}`).join('\n'), '보신 결과를 이 대화에 적어 주시면 됩니다.'] : []),
    ...(see.length ? [`**직접 봐 주시면 좋은 것 ${see.length}**`, see.map(c => `- ${c.text}`).join('\n')] : []),
    ...(path.length ? ['**어디까지 왔나**', path.join('  \n')] : []),
    b.goal ? `**다 되면** ${b.goal}` : '',
    ...now,
    [b.loop ? loopInfo(b.loop) : '', acceptanceLine(b), b.failed ? `실패 시도 ${b.failed}건` : ''].filter(Boolean).join(' · '),
    ...[...warnings(b), ...notes(b)].map(x => `⚠️ ${x}`),
    `\`${b.dir}\``,
  ].filter(Boolean).join('\n\n')
}

// ── 보내는 글: 패널과 웹이 모두 이 함수로 만든다 ─────────────
/** 글을 받는 대화가 도는 곳. 골을 다시 시작하는 방법이 다르다 */
export type Host = 'claude' | 'codex' | 'other'

/** 화면에서 누른 것. on은 누를 때 화면에 보이던 것이다(부탁은 face, 그 밖에는 글). 그사이 기록이 바뀌어 다른 것을 가리키게 됐으면 보내지 않는다 */
export type Order =
  | { kind: 'answer'; picks: { n: number; id: string; label: string; on?: string }[] }
  | { kind: 'still'; n?: number; id?: string }
  | { kind: 'explain'; n?: number; id?: string }
  | { kind: 'look'; i: number; on?: string }
  | { kind: 'task'; ms: string; i: number; act?: number; label?: string; text?: string; on?: string }

/** text: 보낼 글 · label: 화면에 남길 이름 · asks: 이 글로 답한 부탁 번호 · task: 이 글이 붙은 작업 · about: 이 글이 다루는 부탁의 지금 모습(번호가 비면 기록 전체) */
export type Letter = { text: string; label: string; asks: string[]; task: string; about: { id: string; was: string }[] }

// 부탁이 화면에 보인 모습: 질문, 방법, 답과 고르면 생기는 일, 주의. 이 가운데 하나라도 달라지면 골라 둔 답을 버리고, 이미 눌렀으면 보내지 않는다
export const face = (a: Ask): string => JSON.stringify([a.text, a.how, a.answers, a.unsure])

const snap = (a: Ask) => ({ id: a.id, was: JSON.stringify(a) })
const snapAll = (b: Board) => ({ id: '', was: JSON.stringify(records(b)) })

// 받은 쪽이 이 글을 다뤘는가: 부탁이 풀렸거나, 왜 아직인지 적혀 글이 달라졌다. 부탁이 잠시 안 보이는 것(기록을 다시 쓰는 중)은 다룬 것이 아니다.
// started: 글이 전해졌는가. 아직 차례를 기다리는 글이면(false), 달라진 것은 하던 일이 부탁을 다듬은 것이므로 풀린 것만 센다.
// 알 수 없으면(null) 날짜가 새로 적힌 것까지 센다. 받은 쪽은 아직인 까닭을 날짜와 함께 적는다
export function handled(b: Board, about: Letter['about'], started: boolean | null = true): boolean {
  const waits = (a: Ask, was: string) => (started ? JSON.stringify(a) === was : a.open && !(started === null && dates(JSON.stringify(a)) > dates(was)))
  return about.length > 0 && !b.blank && about.every(p => (p.id
    ? b.asks.some(a => a.id === p.id) && !b.asks.some(a => a.id === p.id && waits(a, p.was))
    : started !== false && JSON.stringify(records(b)) !== p.was))
}
const dates = (s: string): number => s.match(/\d{4}-\d{2}-\d{2}|\d{4}\s*[.\/년]\s*\d{1,2}\s*[.\/월]\s*\d{1,2}|\d{1,2}월\s*\d{1,2}일/g)?.length ?? 0

// 기다리던 글이 전해진 때의 모습. 그 뒤에 달라진 것부터 받은 쪽이 다룬 것으로 본다
export const reshot = (b: Board, about: Letter['about']): Letter['about'] => about.map(p => {
  if (!p.id) return snapAll(b)
  const a = b.asks.find(x => x.id === p.id && x.open)
  return a ? snap(a) : p
})

function resumeLine(b: Board, host: Host): string {
  if (host === 'other' || !b.goalCommand) return '남은 작업이 있으면 PLAN.md의 다음 작업부터 이어서 해 주세요.'
  return host === 'codex'
    ? '남은 작업이 있으면 골 폴더 goal-command.md에서 맨 앞의 `/goal `만 뺀 본문으로 create_goal을 불러 골을 다시 시작하고 끝까지 이어 가 주세요. 그 도구가 없으면 같은 본문대로 바로 이어서 해 주세요.'
    : '남은 작업이 있으면 골 폴더 goal-command.md에 지금 적힌 `/goal` 줄을 답의 마지막 문단에 그대로 적어 골을 다시 시작해 주세요.'
}

const LOOP_BACK = ' 풀렸으면 LOOP.md의 `status`도 `active`로 되돌리고, 골이 다 끝나면 `done`으로 바꿔 주세요.'

const STILL = (b: Board, host: Host) => [
  '파일과 설정, 커밋의 실제 내용을 보고 확인해 주세요. 커밋 제목만 보고 풀렸다고 하지 마세요.',
  `이미 풀렸으면 근거를 한 줄로 알려 주고, 부탁은 \`[x]\`로 바꾸고 풀린 \`BLOCKED:\` 줄은 모두 \`~~\`로 그은 뒤 PLAN.md 마커를 고쳐 주세요.${b.loop?.status === 'gate_pending' ? LOOP_BACK : ''} ${resumeLine(b, host)}`,
  '아직 필요하면 표시를 그대로 두고, 제가 무엇을 하거나 정하면 되는지 쉬운 말로 짧게 다시 알려 주세요. 제 대신 정하거나 실행하지 마세요.',
].join('\n')

const folder = (b: Board) => `골 폴더: ${b.dir.replace(/[\r\n]+/g, ' ')}` // 폴더 이름에 든 줄바꿈이 새 문장처럼 읽히지 않게

const askAt = (b: Board, n?: number, id?: string): Ask | undefined =>
  n !== undefined && b.asks[n]?.open && b.asks[n].id === id ? b.asks[n] : b.asks.find(a => a.open && a.id === id)

// 고른 답을 보내기 전에 한 번 더 확인할 까닭. 없으면 빈 문자열
export function whyConfirm(a: Ask, label: string): string {
  return a.unsure ? '이 부탁에는 주의할 점이 적혀 있지 않습니다. 되돌리기 어려운 일인지 한 번 더 봐 주세요.' : a.answers.find(x => x.label === label)?.caution ?? ''
}

// 보내는 글은 한국어다. 한국어가 아닌 골이면 쓰던 언어로 답해 달라는 줄을 붙인다. 붙이지 않으면 AI가 한국어로 답하기 시작한다.
// 영어로 적은 골에도 한국어 이름이 섞일 수 있어, 글자 다섯에 하나는 넘게 한국어일 때만 한국어 골로 본다
const korean = (b: Board) => {
  const said = [b.name, b.goal, ...b.milestones.flatMap(m => [m.name, ...m.tasks.map(t => t.text)]), ...b.asks.map(a => a.text)].join(' ')
  return (said.match(/[가-힣]/g)?.length ?? 0) * 5 > (said.match(/\p{L}/gu)?.length ?? 0)
}

export function compose(b: Board, o: Order, host: Host): Letter | { error: string } {
  const made = letter(b, o, host)
  return 'error' in made || korean(b) ? made : { ...made, text: `${made.text}\n\nPlease reply in the language I have been using in this conversation, and keep the goal files in the language they are written in.` }
}

function letter(b: Board, o: Order, host: Host): Letter | { error: string } {
  // 옮겨 적은 글(질문, 답, 기록)은 목록 줄로 적는다. 그 안의 낱말("캘린더에 추가해도 될까요?")을 새 요청으로 읽고 상관없는 스킬을 부르지 않게
  const head = (title: string, ...lines: string[]) => [`[playmaker] ${title}`, folder(b), ...lines.filter(Boolean).map(l => `- ${l}`)].join('\n')
  if (o.kind === 'answer') {
    const picks = o.picks.map(p => ({ a: askAt(b, p.n, p.id), label: p.label }))
    if (picks.length === 0) return { error: '고른 답이 없습니다.' }
    if (picks.some(p => !p.a)) return { error: '그사이 풀린 부탁이 있어 보내지 않았습니다. 화면을 다시 보고 골라 주세요.' }
    if (picks.some(p => !p.a!.answers.some(x => x.label === p.label))) return { error: '그사이 고를 수 있는 답이 바뀌어 보내지 않았습니다. 화면을 다시 보고 골라 주세요.' }
    if (picks.some((p, i) => (o.picks[i]!.on ?? face(p.a!)) !== face(p.a!))) return { error: '그사이 부탁이 바뀌어 보내지 않았습니다. 화면을 다시 보고 골라 주세요.' }
    const said = (p: (typeof picks)[number]) => { const x = p.a!.answers.find(y => y.label === p.label)!; return x.effect ? `${x.label} (${x.effect})` : x.label }
    return {
      text: [
        head('부탁에 대한 답입니다.', ...picks.flatMap(p => [`질문: ${p.a!.id} ${p.a!.text}`, `답: ${said(p)}`])),
        [
          '먼저 이 부탁이 아직 필요한지, 답이 사실과 맞는지 확인해 주세요. 이미 풀렸으면 다시 하지 말고 표시만 정리해 주세요.',
          `풀린 부탁은 \`[x]\`로 바꾸고, 풀린 \`BLOCKED:\` 줄은 모두 \`~~\`로 그어 주세요.${b.loop?.status === 'gate_pending' ? LOOP_BACK : ''} 안 풀린 것은 그대로 두고 무엇이 아직 안 됐는지 오늘 날짜(YYYY-MM-DD)와 함께 적어 주세요.`,
          `그다음 이 부탁이 걸린 작업까지 마치고 PLAN.md 마커를 고쳐 주세요. 미루겠다는 답이면 그 부탁과 작업은 \`[!]\`로 둔 채 부탁의 이유 칸에 미룬 날짜만 덧붙이고, 마치지도 남은 작업으로 세지도 마세요. ${resumeLine(b, host)}`,
        ].join('\n'),
      ].join('\n\n'),
      label: picks.length === 1 ? picks[0]!.label : `고른 답 ${picks.length}개`,
      asks: picks.map(p => p.a!.id),
      task: '',
      about: picks.map(p => snap(p.a!)),
    }
  }
  if (o.kind === 'still') {
    const a = askAt(b, o.n, o.id)
    if (o.id !== undefined && !a) return { error: '이미 풀린 부탁이라 보내지 않았습니다.' }
    const rec = records(b)
    if (!a && rec.length === 0) return { error: '확인할 기록이 없어 보내지 않았습니다.' }
    const text = a
      ? head('이 부탁이 아직 필요한지 확인해 주세요.', `질문: ${a.id} ${a.text}`, a.date ? `물은 날: ${a.date}` : '')
      : head('이 기록이 아직 필요한지 확인해 주세요.', ...rec.map(r => `기록: ${r.replace(/\s+/g, ' ')}`))
    return { text: `${text}\n\n${STILL(b, host)}`, label: a ? '아직 필요한지 확인' : '기록 확인', asks: [], task: '', about: [a ? snap(a) : snapAll(b)] }
  }
  if (o.kind === 'explain') {
    const a = askAt(b, o.n, o.id)
    if (o.id !== undefined && !a) return { error: '이미 풀린 부탁이라 보내지 않았습니다.' }
    return {
      text: a
        ? `${head('이 부탁을 쉽게 설명해 주세요.', `질문: ${a.id} ${a.text}`)}\n\n무엇을 왜 해야 하는지, 답마다 무엇이 달라지는지 개발 용어 없이 짧게 설명해 주세요. 아직 아무것도 바꾸지 마세요.`
        : `${head('지금 하는 일을 쉽게 설명해 주세요.')}\n\n지금 무엇을 왜 하고 있는지 개발 용어 없이 짧게 설명해 주세요. 일하던 중이면 그대로 이어서 하고, 멈춰 있으면 새로 시작하지 마세요.`,
      label: '쉬운 설명', asks: [], task: '', about: [],
    }
  }
  if (o.kind === 'look') {
    const c = b.checks[o.i]
    if (!c || (o.on ?? c.text) !== c.text) return { error: '그사이 확인할 항목이 바뀌어 보내지 않았습니다. 화면을 다시 보고 눌러 주세요.' }
    return { text: `${head('이 확인을 어떻게 하면 되는지 알려 주세요.', `확인할 것: ${c.id ? `${c.id} ` : ''}${c.text}`)}\n\n어디서 무엇을 보면 되는지 차례대로 짧게 알려 주세요. 아직 아무것도 바꾸지 마세요.`, label: '확인하는 방법', asks: [], task: '', about: [] }
  }
  const m = b.milestones.find(x => x.id === o.ms)
  const t = m?.tasks[o.i]
  const act = !t || o.act === undefined ? undefined : actionsFor(b, t.state)[o.act]
  if (!m || !t || (o.on ?? t.text) !== t.text || (o.act !== undefined && (!act || (o.label ?? act[0]) !== act[0]))) return { error: '그사이 작업이 바뀌어 보내지 않았습니다. 화면을 다시 보고 눌러 주세요.' }
  const body = act ? act[1] : (o.text ?? '').trim()
  const mine = openAsks(b).find(a => a.taskId && a.taskId === t.id)
  if (!body) return { error: '보낼 글이 비어 있습니다.' }
  return {
    text: `[playmaker · ${taskId(m, t, o.i)}] ${t.text}\n${folder(b)}\n(M${m.id} ${m.name} · 지금 상태: ${STATE_LABEL[t.state]})\n\n${body === STILL_BODY ? STILL(b, host) : body}`,
    label: act ? act[0] : '직접 쓴 글', asks: [], task: taskId(m, t, o.i), about: body !== STILL_BODY ? [] : [mine ? snap(mine) : snapAll(b)],
  }
}

// ── 작업판의 카드 행동 ─────────────
// "승인하고 진행"은 두지 않는다: 무엇을 승인하는지 글에 없어 받은 대화가 다시 멈춘다
const STILL_BODY = '(아직 필요한지 확인)' // 보낼 때 받는 곳에 맞는 글로 바뀐다
const ACTIONS: Record<TaskState, [label: string, body: string][]> = {
  waiting: [
    ['무엇을 확인해야 하나?', '이 작업에서 제가 무엇을 확인하거나 결정해야 하는지, 선택지가 있으면 선택지와 추천을 개발 용어 없이 짧게 알려 주세요. 아직 아무것도 바꾸지 마세요.'],
    ['아직 필요한지 확인해 줘', STILL_BODY],
    ['보류', '이 작업은 보류합니다. 다른 작업을 먼저 진행하고, 보류 사유를 PROGRESS.md에 남겨 주세요.'],
  ],
  doing: [
    ['진행 상황 알려줘', '이 작업을 지금 어디까지 했고 남은 게 무엇인지 짧게 알려 주세요.'],
    ['막힌 게 있나?', '이 작업에서 막힌 부분이 있으면 무엇이 필요한지 알려 주세요. 없으면 계속 진행해 주세요.'],
  ],
  todo: [
    ['이것부터 해', '이 작업을 다음 작업으로 먼저 진행해 주세요.'],
    ['계획 설명해', '이 작업을 어떻게 할 계획인지 짧게 설명해 주세요. 아직 시작하지는 마세요.'],
  ],
  done: [
    ['결과 보여줘', '이 작업의 결과물과 확인 방법을 짧게 알려 주세요.'],
    ['다시 검증해', '이 작업이 실제로 끝났는지 다시 검증하고 결과를 알려 주세요. 문제가 있으면 마커를 [>]로 되돌려 주세요.'],
  ],
}

// insane-loop가 붙은 골에서만 뒤에 덧붙는 카드 행동
const LOOP_ACTIONS: Partial<Record<TaskState, [label: string, body: string][]>> = {
  doing: [['접근 바꿔서 다시', '이 작업을 insane-loop 사다리 2단으로 처리해 주세요. LOOP.md의 reviewer 설정으로 접근을 바꿔 다시 시도하고 회차 기록을 남겨 주세요.']],
  done: [['DoD 다시 판정', 'VALIDATION 전체를 다시 실행해 insane-loop DoD(전체 통과 + blocking 가정 0)를 판정하고 LOOP.md에 회차로 기록해 주세요.']],
}

export function actionsFor(b: Board, state: TaskState): [label: string, body: string][] {
  return [...ACTIONS[state], ...(b.loop ? LOOP_ACTIONS[state] ?? [] : [])]
}

const STATE_LABEL: Record<TaskState, string> = { todo: '대기', doing: '진행', done: '완료', waiting: '사람 대기' }

export function taskId(m: Milestone, t: Task, i: number): string {
  return t.id ?? `M${m.id}-${i + 1}`
}

// ── insane-loop 저널(LOOP.md) ───────────────────────────────
// 형식이 조금 흔들려도(굵게, 영어 키, ### 회차) 읽는다. 루프 저널로 볼 근거(status 또는 회차)가 없으면 null
const LOOP_STATUS: [RegExp, Loop['status']][] = [
  [/^(?:gate[_\s-]?pending|gate|판단\s*대기)/i, 'gate_pending'],
  [/^(?:done|complete[d]?|완료)/i, 'done'],
  [/^(?:stopped|stop|중단|멈춤)/i, 'stopped'],
  [/^(?:active|running|진행)/i, 'active'],
]

function loopStatus(v: string): Loop['status'] | null {
  return LOOP_STATUS.find(([re]) => re.test(v.trim()))?.[1] ?? null
}

function gateOf(verdict: string): string | null {
  const m = verdict.match(/gate[_\s-]?pending\s*[:：—.,·-]*\s*(.*)$/i)
  return m ? clean(m[1]) : null
}

export function parseLoop(text: string): Loop | null {
  type Round = { n: number; passed: number | null; total: number | null; ladder: number | null; reviewer: string; verdict: string }
  let status: Loop['status'] | null = null
  let reviewer = ''
  const rounds: Round[] = []
  let cur: Round | null = null
  for (const raw of outsideFences(printable(text))) {
    const line = raw.replace(/\*\*|__|`/g, '')
    const head = line.match(/^#{2,4}\s*(?:회차|round)\s*(\d+)/i)
    if (head) { cur = { n: Number(head[1]), passed: null, total: null, ladder: null, reviewer: '', verdict: '' }; rounds.push(cur); continue }
    if (/^#{1,2}\s/.test(line)) { cur = null; continue }
    const f = line.match(/^\s*[-*]\s+([^:：]+?)\s*[:：]\s*(.*)$/)
    if (!f) continue
    const key = f[1].trim().toLowerCase()
    const value = f[2].trim()
    if (!cur) {
      if (key === 'status' || key === '상태') status = loopStatus(value) ?? status
      else if (key === 'reviewer' || key === '리뷰어') reviewer = clean(value.replace(/\(.*?\)/g, ''))
      continue
    }
    if (/^(?:검증|validation|verify|verification)$/.test(key)) {
      const n = value.match(/(\d+)\s*\/\s*(\d+)/)
      if (n) { cur.passed = Number(n[1]); cur.total = Number(n[2]) }
    } else if (/^(?:사다리|ladder)/.test(key)) {
      const st = value.match(/[123]/)
      if (st) cur.ladder = Number(st[0])
      const rv = value.match(/(?:리뷰어|reviewer)\s*[:：]\s*(.+)$/i)
      if (rv) cur.reviewer = clean(rv[1])
    } else if (/^(?:리뷰어|reviewer)$/.test(key)) {
      cur.reviewer = clean(value)
    } else if (/^(?:판정|verdict|decision)$/.test(key)) {
      cur.verdict = clean(value)
    }
  }
  const last = rounds[rounds.length - 1]
  if (!status && !last) return null
  // 마지막 회차의 판정이 상태 줄보다 새 기록이다. 질문 뒤로 회차가 더 나갔으면 그 질문은 지나갔다
  const asked = last ? gateOf(last.verdict) : null
  const over = /^(?:done|완료)\s*(?:$|[.,(:：·—–-])/i.test(last?.verdict ?? '') // "완료 조건 미달"은 완료가 아니다
  if (!status || (status === 'gate_pending' && last?.verdict && asked === null)) status = asked !== null ? 'gate_pending' : over ? 'done' : 'active'
  if (status === 'active' && over) status = 'done' // 마지막 회차를 완료로 판정하고 머리말만 안 고친 경우
  return {
    status,
    round: last?.n ?? 0,
    passed: last?.passed ?? null,
    total: last?.total ?? null,
    ladder: last?.ladder ?? null,
    reviewer: last?.reviewer || reviewer,
    gateQuestion: status === 'gate_pending' ? asked ?? '' : '',
  }
}

// 위 폴더에서 찾은 LOOP.md가 이 골의 것일 때만 돌려준다. 머리말의 validation(없으면 prd) 경로로 가린다.
// 같은 폴더에 있거나 경로가 적혀 있지 않으면 이 골의 것으로 본다
export function loopFor(text: string, loopDir: string, goalDir: string): Loop | null {
  const l = parseLoop(text)
  if (!l || loopDir === goalDir) return l
  const head = (text.split(/^#{2,4}\s*(?:회차|round)/im)[0] ?? '').replace(/\*\*|__|`/g, '')
  const validation = refDir(head.match(/^(?:.*\s\/\s+|\s*[-*]\s+)validation\s*[:：]\s*(.+)$/im)?.[1])
  const prd = refDir(head.match(/^\s*[-*]\s+prd\s*[:：]\s*(.+?)(?:\s+\/\s+validation\s*[:：].*)?$/im)?.[1])
  const ref = validation ?? prd
  if (ref === null) return l
  const inHome = ref.startsWith('~/')
  const full = ref.startsWith('/') ? ref : normalize(`${loopDir}/${ref}`)
  const same = inHome ? goalDir.endsWith(ref.slice(1)) : goalDir === full || (!ref.startsWith('/') && ref !== '' && goalDir.endsWith(`/${ref}`))
  return same || (validation === null && full.startsWith(`${goalDir}/`)) ? l : null
}

// "PRD/VALIDATION.md (메모)" → "PRD" · "VALIDATION.md" → "" · 경로가 아닌 말 → null
function refDir(value: string | undefined): string | null {
  const v = (value ?? '').replace(/\([^)]*\)/g, ' ').replace(/["']/g, '').trim()
  const path = /^(?:~?\/|\.\.?\/)/.test(v) ? v.replace(/(\.md)\s.*$/i, '$1') : /\s/.test(v) ? '' : v
  if (!path || !/[/.]/.test(path)) return null
  return path.replace(/(?:^|\/)[^/]+\.md$/i, '').replace(/^\.\//, '').replace(/\/+$/, '')
}

// "/a/./b/../c/" → "/a/c"
export function normalize(p: string): string {
  const out: string[] = []
  for (const x of p.split('/')) {
    if (x === '..') out.pop()
    else if (x && x !== '.') out.push(x)
  }
  return `/${out.join('/')}`
}

// "루프 회차 3 · 검증 4/6 · 사다리 2단" / 끝났으면 "루프 완료 · 회차 5 · 검증 6/6"
export function loopInfo(l: Loop): string {
  const parts = { done: ['루프 완료'], stopped: ['루프 멈춤'], gate_pending: ['루프가 답을 기다림'], active: [] as string[] }[l.status]
  if (l.round) parts.push(parts.length ? `회차 ${l.round}` : `루프 회차 ${l.round}`)
  else if (!parts.length) parts.push('루프 회차 기록 없음')
  if (l.total) parts.push(`검증 ${l.passed}/${l.total}`)
  if (l.ladder) parts.push(`사다리 ${l.ladder}단`)
  return parts.join(' · ')
}

