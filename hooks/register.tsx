import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'
import type { Ask, Board, Check, Loop, Milestone, Pending, Task, TaskState } from '../types'
import { about, acceptanceLine, actionsFor, askNo, commonCaution, compose, counts, dayText, face, farLine, handled, loopFor, loopInfo, looks, musts, normalize, noteLine, notes, nudge, openAsks, readBoard, records, reshot, restLine, steps, summaryLine, summaryText, taskId, warnings, whyConfirm, youLine } from './parse'
import type { Order, Step } from './parse'

const PANE = 'playmaker'
const TITLE = '골 진행'
const SKIP = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.venv', 'Library', 'Applications'])
const MAX_DIRS = 150 // 세션 시작 지연 방지: 탐색 폴더 수 상한
const ACTIVE_MS = 7 * 24 * 3600 * 1000
const POLL_MS = 3000
const STALE_MS = 10 * 60_000 // 기록이 이만큼 그대로이고 이 세션도 쉬고 있으면 멈춰 있을 수 있다고 알린다
const AGAIN_MS = 400 // 이보다 빨리 이어진 누름은 두 번 누르기로 보고 버린다
const LOOSE_MS = 60_000 // 돌고 있는 턴에 끼워 넣은 질문은 답이 끝난 때를 알 수 없어 1분 뒤 잠금만 푼다
const WIDE = 72 // 작업판: 이 폭 이상이면 상태 3열, 미만이면 세로 쌓기
const WIDE_GLANCE = 100 // 한눈에: 이 폭 이상이면 단계 길을 오른쪽에 둔다
const CAP = 10 // 열 하나에 보여 줄 카드 수

const board = atom({ plugin: 'playmaker', key: 'board' } as const, null as Board | null, { shape: 'board-5' })
const screen = atom({ plugin: 'playmaker', key: 'screen' } as const, 'glance' as 'glance' | 'work')
const view = atom({ plugin: 'playmaker', key: 'view' } as const, 'state' as 'state' | 'milestone')
const webUrl = atom({ plugin: 'playmaker', key: 'webUrl' } as const, null as { dir: string; url: string } | null)
const expandDone = atom({ plugin: 'playmaker', key: 'expandDone' } as const, false)
// 카드를 누르면 그 카드 아래에 행동 버튼 줄이 펼쳐진다(대화상자 없음). on은 펼칠 때의 작업 글
const selected = atom({ plugin: 'playmaker', key: 'selected' } as const, null as { key: string; on: string; compose: boolean } | null)
// 한눈에: 부탁마다 고른 답, 보내기 전 확인 중인지, 펼친 단계
const picks = atom({ plugin: 'playmaker', key: 'picks' } as const, {} as Record<string, string>)
const care = atom({ plugin: 'playmaker', key: 'care' } as const, false)
const unfolded = atom({ plugin: 'playmaker', key: 'unfolded' } as const, null as number | null)
// 보낸 글. 그 글로 시작한 턴이 끝날 때까지 새로 보내지 않는다(반대 지시가 연달아 들어가는 것 방지)
const pending = atom({ plugin: 'playmaker', key: 'pending' } as const, null as Pending | null, { shape: 'pending-4' })
const working = atom({ plugin: 'playmaker', key: 'working' } as const, false) // 이 세션이 지금 일하는 중인가

let running: string | null = null // 지금 도는 본 대화 턴
let from = '' // 그 턴을 시작한 것이 보드(이 화면이나 웹)에서 보낸 글이면 그 글의 골 폴더
let seen = '' // 이 창이 마지막으로 읽거나 쓴 골 폴더. 찾는 범위보다 깊어도 후보에 넣는다. 어느 골인지 정하지는 않는다
let hands = '' // 그중 이 대화가 쓴 것. 줄이 같은 안 끝난 골이 여럿이면 이 골이다
let home: { dir: string; show: boolean } | null = null // 지금 보드의 골. /clear나 /resume으로 대화가 바뀌면 보드 상태가 비므로 이것으로 다시 연다
const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

// 골마다 부탁 번호가 Q1부터라 폴더를 함께 적는다. 질문이나 답이 바뀌면 다른 부탁으로 보고 골라 둔 답을 버린다
const askKey = (b: Board, a: Ask) => `${b.dir}#${a.id}#${face(a)}`
type Pick = { a: Ask; label: string; why: string }
// 지금 고른 답. 그사이 풀렸거나 답이 바뀐 부탁은 빠진다
const chosen = (b: Board, p: Record<string, string>): Pick[] => openAsks(b).flatMap(a => {
  const label = p[askKey(b, a)]
  return label !== undefined && a.answers.some(x => x.label === label) ? [{ a, label, why: whyConfirm(a, label) }] : []
})

// 창을 둘 띄우면 잠금이 따로라 한쪽에서 보낸 답을 다른 쪽이 모른다. 보낸 답을 창들이 함께 쓰는 저장소에 적어 두고, 다른 창이 같은 부탁에 답하려 하면 한 번 알린다.
// 저장소를 쓸 수 없으면 알리지 못할 뿐 보내는 데는 지장이 없다
type Told = { by: string; at: number; label: string; was: string }
const TOLD_MS = 6 * 3600_000 // 그 창이 꺼져서 지우지 못한 것은 이만큼만 본다
const toldKey = (dir: string, id: string) => `sent:${dir}#${id}`
const warned = new Set<string>() // 이미 알린 쪽지
let noting: Promise<unknown> = Promise.resolve() // 이 창이 쪽지를 적고 지우는 차례. 보내는 일은 이것을 기다리지 않는다

// 다른 대화가 이미 답했고 아직 알리지 않은 부탁들의 답
async function toldElsewhere($: any, b: Board, about: Pending['about']): Promise<string[]> {
  const got: string[] = []
  try {
    const me = await $.session.id()
    for (const { id } of about) {
      const t: Told | undefined = await $.store.get(toldKey(b.dir, id)), once = `${b.dir}#${id}#${t?.at}`
      if (!t || t.by === me || Date.now() - t.at > TOLD_MS || warned.has(once) || handled(b, [{ id, was: t.was }], null)) continue // 글만 다듬은 것은 다룬 것이 아니다
      warned.add(once)
      got.push(t.label)
    }
  } catch { /* 알리지 못할 뿐이다 */ }
  return got
}
// labels가 있으면 적고, 없으면 그 글(at)이 적은 것만 지운다
const tell = ($: any, p: { dir: string; at: number; about: Pending['about'] }, labels?: Record<string, string>): Promise<unknown> => (noting = noting.then(async () => {
  try {
    const by = await $.session.id()
    for (const { id, was } of p.about) {
      const key = toldKey(p.dir, id), t: Told | undefined = labels ? undefined : await $.store.get(key)
      if (labels) await $.store.set(key, { by, at: p.at, label: labels[id] ?? '', was })
      else if (t && t.by === by && t.at === p.at) await $.store.delete(key)
    }
  } catch { /* 다른 창에 알리지 못할 뿐이다 */ }
}))
// 이 대화가 적은 쪽지를 모두 지운다: 대화가 끝나면 그 답을 다룰 턴도 없다
async function forget($: any, by: string) {
  try { for (const k of await $.store.keys()) if (k.startsWith('sent:') && (await $.store.get(k))?.by === by) await $.store.delete(k) } catch { /* 6시간 뒤에는 보지 않는다 */ }
}

// 사람이 누른 것을 이 세션에 보낸다. 글은 웹 보드와 같은 함수(compose)로 만든다.
// 보내기 직전에 기록을 다시 읽는다. 화면에 보이던 것과 달라졌으면 compose가 거절한다
async function sendOrder($: any, order: Order | ((b: Board) => Order), said: Record<string, string> = {}): Promise<boolean> {
  const shown = await read($, board)
  if (!shown) return false
  const b = await refresh($, shown.dir).catch(() => shown)
  const busy = await read($, pending)
  if (busy) { $.ui.toast(`먼저 보낸 글(「${busy.label}」)의 답을 기다리는 중입니다`); return false }
  const made = compose(b, typeof order === 'function' ? order(b) : order, 'claude')
  if ('error' in made) { $.ui.toast(made.error); return false }
  const theirs = made.asks.length ? await toldElsewhere($, b, made.about) : []
  if (theirs.length) {
    // 알림 칸은 석 줄뿐이다. 답 이름이 길면 줄여서 뒤의 할 일이 잘리지 않게 한다
    $.ui.toast(`이미 답한 부탁입니다(${theirs.map(x => `「${x.length > 12 ? `${x.slice(0, 11)}…` : x}」`).join(', ')}). 한 번 더 누르면 지금 고른 답을 보냅니다. 다른 창이 있으면 먼저 봐 주세요`, { timeoutMs: 12_000 })
    return false
  }
  // 골이 도는 동안에는 묻는 글을 돌고 있는 턴에 끼워 넣는다. 기다리면 골이 끝난 뒤에야 답이 온다.
  // 부탁의 답과 "아직 필요한지"는 골을 다시 시작하게 하므로 자기 턴으로 보낸다
  const loose = !!running && !made.about.length
  const card = await read($, selected)
  const at = Date.now()
  await update($, pending, () => ({ dir: b.dir, label: made.label, task: made.task, text: made.text, asks: made.asks, about: made.about, picks: said, at, turnId: loose ? running : null, queued: !loose && !!running, loose }))
  await update($, selected, () => null)
  await update($, care, () => false)
  const note = { dir: b.dir, at, about: made.about }
  if (made.asks.length) void tell($, note, Object.fromEntries((typeof order !== 'function' && order.kind === 'answer' ? order.picks : []).map(x => [x.id, x.label])))
  try {
    const r: any = loose ? await $.prompt.submit({ text: made.text, asUser: true, wait: false }) : await submitAsPerson($, made.text, made.label)
    if (r?.drop) throw new Error(r.drop)
    return true
  } catch {
    if (made.asks.length) void tell($, note)
    await update($, pending, p => (p?.at === at && p.text === made.text ? null : p)) // 그사이 다른 답을 보냈으면 그 답의 잠금은 그대로 둔다
    await update($, selected, () => card)
    $.ui.toast('보내지 못했습니다. 다시 눌러 보시고, 그래도 안 되면 이 대화에 직접 적어 주세요')
    return false
  }
}

// consent: 이 글이 사람이 이 화면에서 누른 결과임을 남긴다(돈이 들거나 밖으로 나가는 답이 사람의 승인으로 쳐지게).
// consent를 모르는 옛 판이 거절했을 때만 빼고 다시 보낸다. 다른 까닭의 실패까지 다시 보내면 같은 답이 두 번 간다
async function submitAsPerson($: any, text: string, said: string) {
  try { return await $.prompt.submit({ text, asUser: true, consent: `플레이메이커에서 누름: ${said}` }) } catch (e: any) {
    if (!/consent/i.test(String(e?.message ?? e))) throw e
    return $.prompt.submit({ text, asUser: true })
  }
}

async function finish($: any, turnId: string) {
  try {
    if (running === turnId) { running = null; await update($, working, () => false) }
    const p = await read($, pending)
    if (p?.turnId !== turnId) return
    await update($, pending, () => null)
    if (p.asks.length) await tell($, p)
  } catch { /* 잠금 표시만 영향 */ }
}

async function sendAnswers($: any) {
  const b = await read($, board)
  if (!b) return
  const was = await read($, picks)
  const got = chosen(b, was)
  const said = Object.fromEntries(got.map(x => [askKey(b, x.a), x.label]))
  // 보내는 답은 먼저 비운다. submit은 그 글의 차례가 와야 돌아오므로, 기다렸다 비우면 그사이 다른 답을 보낼 때 같은 답이 또 간다
  await update($, picks, p => Object.fromEntries(Object.entries(p).filter(([k]) => !(k in said))))
  const ok = await sendOrder($, { kind: 'answer', picks: got.map(x => ({ n: b.asks.indexOf(x.a), id: x.a.id, label: x.label, on: face(x.a) })) }, said)
  if (!ok) await update($, picks, p => ({ ...Object.fromEntries(Object.entries(was).filter(([k]) => k in said)), ...p }))
}

// 카드를 가리키는 이름: 작업 번호. 번호가 없거나 같은 번호가 앞에 또 있으면 순서로 가리킨다
const refOf = (m: Milestone, i: number): string => { const id = m.tasks[i]?.id; return id && m.tasks.findIndex(t => t.id === id) === i ? id : `#${i}` }

// 펼쳐 둔 카드의 작업에 대해 보낸다. 위에 새 작업이 끼어들어도 다른 작업으로 가지 않는다.
// 순서로 가리킨 카드는 펼칠 때와 글이 같은지도 본다
async function sendTask($: any, ms: string, ref: string, more: { act?: number; text?: string }): Promise<boolean> {
  const byOrder = ref.startsWith('#')
  const at = (b: Board) => (byOrder ? Number(ref.slice(1)) : b.milestones.find(x => x.id === ms)?.tasks.findIndex(t => t.id === ref) ?? -1)
  const card = await read($, selected)
  const words = byOrder && card?.key === `${ms}:${ref}` ? { on: card.on } : {}
  // 누른 버튼의 이름은 지금 화면에 그려진 보드에서 읽는다. 그사이 작업 상태가 바뀌어 그 자리가 다른 행동이 됐으면 보내지 않는다
  const drawn = await read($, board)
  const state = drawn?.milestones.find(x => x.id === ms)?.tasks[at(drawn)]?.state
  const said = drawn && state && more.act !== undefined ? { label: actionsFor(drawn, state)[more.act]?.[0] ?? '' } : {}
  return sendOrder($, b => ({ kind: 'task', ms, i: at(b), ...words, ...said, ...more }))
}

// PLAYMAKER_AUTO_OPEN=0이면 세션 시작 때 보드를 자동으로 열지 않는다(/playmaker로는 그대로 열린다). 기본은 켜짐
async function autoOpenOff($: any): Promise<boolean> {
  try { return (await $.env.get('PLAYMAKER_AUTO_OPEN'))?.trim() === '0' } catch { return false }
}

async function isGoalDir($: any, dir: string): Promise<boolean> {
  try {
    return (await $.fs.exists(`${dir}/PLAN.md`)) && (await $.fs.exists(`${dir}/PROGRESS.md`))
  } catch {
    return false
  }
}

async function touchedAt($: any, dir: string): Promise<number> {
  const a = await $.fs.stat(`${dir}/PLAN.md`)
  const b = await $.fs.stat(`${dir}/PROGRESS.md`)
  return Math.max(a.mtimeMs, b.mtimeMs)
}

// 작업 폴더 → 하위 2단계까지, 이름순(결정론적)으로 탐색. 최근에 바뀐 골 폴더부터 돌려준다. also: 찾는 범위 밖에 있어도 넣을 폴더
async function goalDirs($: any, base: string, ...also: (string | undefined)[]): Promise<string[]> {
  const found: { dir: string; at: number }[] = []
  let seen = 0
  const visit = async (dir: string, depth: number) => {
    if (++seen > MAX_DIRS) return
    if (await isGoalDir($, dir)) {
      try { found.push({ dir, at: await touchedAt($, dir) }) } catch { /* 읽기 실패한 후보는 건너뜀 */ }
    }
    if (depth >= 2) return
    let entries: any[] = []
    try { entries = await $.fs.list(dir) } catch { return }
    const dirs = entries
      .filter(e => e.kind === 'dir' && !SKIP.has(e.name) && !e.name.startsWith('.'))
      .map(e => e.name as string)
      .sort()
    for (const name of dirs) {
      if (seen > MAX_DIRS) return
      await visit(`${dir}/${name}`, depth + 1)
    }
  }
  await visit(base, 0)
  for (const x of found) x.dir = await oneName($, x.dir)
  for (const x of also) {
    const dir = x && (await oneName($, x))
    if (dir && !found.some(x => x.dir === dir) && (await isGoalDir($, dir))) found.push({ dir, at: await touchedAt($, dir).catch(() => 0) })
  }
  return found.sort((a, b) => b.at - a.at || a.dir.localeCompare(b.dir)).map(x => x.dir)
}

// insane-loop 저널 후보: 골 폴더 → 위로 2단계
function loopDirs(dir: string): string[] {
  const up = (d: string) => d.replace(/\/[^/]+\/?$/, '') || '/'
  return [...new Set([dir, up(dir), up(up(dir))])]
}
const inDir = (d: string, name: string) => `${d === '/' ? '' : d}/${name}`

// 이 골의 저널만. 못 읽거나 형식이 깨졌으면 null: 루프 표시만 빠지고 보드는 그대로
async function loadLoop($: any, dir: string): Promise<Loop | null> {
  for (const d of loopDirs(dir)) {
    const text = await readText($, inDir(d, 'LOOP.md'))
    const l = text === undefined ? null : loopFor(text, d, dir)
    if (l) return l
  }
  return null
}

async function readText($: any, path: string): Promise<string | undefined> {
  try { return (await $.fs.exists(path)) ? await $.fs.read(path) : undefined } catch { return undefined }
}

// 읽는 파일들의 바뀐 시각과 크기. 하나라도 달라지면 다시 읽는다
async function stamp($: any, dir: string): Promise<string> {
  const files = [...['PLAN.md', 'PROGRESS.md', 'VALIDATION.md', 'acceptance.json', 'goal-command.md'].map(x => inDir(dir, x)), ...loopDirs(dir).map(d => inDir(d, 'LOOP.md'))]
  const one = async (p: string) => {
    try { if (!(await $.fs.exists(p))) return ''; const s = await $.fs.stat(p); return `${s.mtimeMs}:${s.size}` } catch { return '' }
  }
  return (await Promise.all(files.map(one))).join('|')
}

// 골 기록을 읽기만 한다. 화면의 보드는 바꾸지 않는다
async function readGoal($: any, dir: string) {
  const plan = await $.fs.read(`${dir}/PLAN.md`)
  const progress = await $.fs.read(`${dir}/PROGRESS.md`)
  const [validation, acceptance, goalCommand, loop] = await Promise.all([readText($, `${dir}/VALIDATION.md`), readText($, `${dir}/acceptance.json`), readText($, `${dir}/goal-command.md`), loadLoop($, dir)])
  return { b: readBoard(dir, { plan, progress, validation, acceptance, goalCommand, loop }), touched: await touchedAt($, dir) }
}

async function refresh($: any, dir: string, show?: boolean): Promise<Board> {
  const { b: parsed, touched } = await readGoal($, dir)
  const now = await $.clock.now()
  const age = Math.max(0, now - touched)
  const active = !parsed.allDone && age < ACTIVE_MS
  const prev = await read($, board)
  const next = { ...parsed, active, touched, stale: age > STALE_MS, show: show ?? (prev?.dir === dir ? prev.show : active) }
  await update($, board, () => next)
  home = { dir, show: !!next.show }
  if (prev && prev.dir !== dir) { // 다른 골로 옮겼으면 앞 골에서 펼쳐 둔 것은 접는다
    await update($, selected, () => null)
    await update($, care, () => false)
    await update($, unfolded, () => null)
  }
  // 보낸 부탁을 받은 쪽이 다뤘으면 턴이 이어지고 있어도(골이 다시 돌아도) 남은 부탁에 답할 수 있게 한다
  const p = await read($, pending)
  if (p?.dir === dir && handled(next, p.about, !!p.turnId)) {
    await update($, pending, () => null)
    if (p.asks.length) await tell($, p)
  }
  return next
}

// 맥은 한글 이름을 풀어쓴 꼴로 저장한 폴더도 모아쓴 이름으로 열어 준다. 폴더에 적힌 그대로의 경로로 부른다
async function asStored($: any, dir: string): Promise<string> {
  if (!dir.startsWith('/') || dir.normalize('NFC') === dir.normalize('NFD')) return dir
  let at = ''
  for (const name of dir.split('/').slice(1)) {
    let real = name
    if (name.normalize('NFC') !== name.normalize('NFD')) {
      try {
        const all: string[] = (await $.fs.list(at || '/')).map((x: any) => x.name)
        real = all.includes(name) ? name : all.find(x => x.normalize() === name.normalize()) ?? name
      } catch { /* 적은 그대로 둔다 */ }
    }
    at += `/${real}`
  }
  return at
}

// 같은 골은 늘 같은 글자로 부른다. 모아쓴 이름으로 열리면(맥) 모아쓴 꼴이다: Claude Code가 시작 폴더를 모아써서 알려 준다. 아니면 폴더에 적힌 그대로다
async function oneName($: any, dir: string): Promise<string> {
  const c = dir.normalize('NFC')
  return c === dir.normalize('NFD') ? dir : (await isGoalDir($, c)) ? c : asStored($, dir)
}

async function locate($: any, arg: string): Promise<string | null> {
  const cwd = await $.session.cwd()
  const want = arg.trim()
  if (want) {
    // `goal/`, `./goal`처럼 적어도 같은 폴더는 같은 경로로 부른다. 다르게 부르면 떠 있는 웹 보드도 위 폴더의 LOOP.md도 알아보지 못한다
    const path = want.startsWith('/') ? want : `${cwd}/${want}`
    const dir = path.startsWith('/') ? normalize(path) : path.replace(/[\\/]+$/, '')
    const real = await oneName($, dir)
    return (await isGoalDir($, real)) ? real : null
  }
  return (await goalDirs($, cwd))[0] ?? null
}

// 방금 돈 /goal이 어느 폴더의 골인가. 골잡이가 만드는 줄은 골마다 거의 같고 아주 같을 수도 있어서 줄만으로는 가릴 수 없다.
// 보드에서 보낸 글(sent)의 턴이 다시 시작한 골이면 그 글의 골이고, 아니면 줄이 같은 안 끝난 골 가운데 이 대화가 쓴 것, 그것도 없으면 가장 최근에 바뀐 것이다. 줄이 같은 골이 없으면 글의 골, 그것도 없으면 가장 최근에 바뀐 골이다.
// own: 그 골이 틀림없다. 줄이 같은 골이 여럿인데 그 글로도 이 대화가 쓴 것으로도 가릴 수 없으면 짐작이므로 아니다
async function goalOf($: any, args: string, sent: string): Promise<{ dir: string | undefined; own: boolean }> {
  sent = sent && (await oneName($, sent))
  const near = hands && (await oneName($, hands))
  const dirs = await goalDirs($, await $.session.cwd(), sent, seen, (await read($, board))?.dir)
  if (!dirs.includes(sent)) sent = '' // 골 폴더가 아니거나 그사이 없어졌다
  let same: string[] = []
  for (const d of dirs) {
    const body = (await readText($, `${d}/goal-command.md`))?.match(/^\s*\/goal\s+(\S[\s\S]*)$/m)?.[1]
    if (body && [body, body.split(/\n\s*\n/)[0]!, body.split('\n')[0]!].some(x => squash(args) === squash(x))) same.push(d) // 옛 골은 여러 줄이다
  }
  if (same.length > 1 && !same.includes(sent)) { // 다 끝난 골은 다시 돌리지 않는다
    const open: string[] = []
    for (const d of same) if (!(await readGoal($, d).then(x => x.b.allDone, () => false))) open.push(d)
    if (open.length) same = open
  }
  if (!sent && same.includes(near)) sent = near
  const dir = same.includes(sent) ? sent : same[0] ?? (sent || dirs[0])
  return { dir, own: !!dir && same.includes(dir) && (dir === sent || same.length === 1) }
}

// 폴더 경로 → 짧은 키 (서버 주소 파일 이름용)
function keyOf(dir: string): string {
  let h = 5381
  for (const ch of dir) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0
  return h.toString(36)
}

type Web = { url: string; reused: boolean } | { error: string }

// 화면을 그리지 않는 호스트(Paseo 등)용: 같은 파서로 도는 로컬 웹 보드를 켜고 주소를 돌려준다
// mode: auto(세션 시작 — 기존 연결이 살아 있으면 유지) · explicit(/playmaker — 이 세션으로 연결)
async function startWeb($: any, dir: string, mode: 'auto' | 'explicit' = 'explicit'): Promise<Web> {
  const root = $.plugin.root
  const or = (p: Promise<string | undefined>) => p.then(v => v ?? '', () => '')
  const paseo = [await or($.env.get('PASEO_AGENT_ID')), await or($.env.get('PASEO_CLI')), await or($.env.get('PASEO_AGENT_CWD'))]
  const r = await $.process.run(['sh', `${root}/web/start.sh`, dir, root, keyOf(dir), ...paseo, mode], { timeoutMs: 30000 })
  const m = r.stdout.match(/^URL (\S+) (reused|started)/m)
  if (m) await update($, webUrl, () => ({ dir, url: m[1] }))
  return m ? { url: m[1], reused: m[2] === 'reused' } : { error: (r.stdout + r.stderr).trim().slice(0, 800) }
}

async function isPaseo($: any): Promise<boolean> {
  try { return !!(await $.env.get('PASEO_AGENT_ID')) } catch { return false }
}

// 그 주소에 떠 있는 보드의 골 폴더. 꺼졌으면 빈 문자열
async function boardAt($: any, url: string): Promise<string> {
  try { return JSON.parse((await $.process.run(['curl', '--noproxy', '*', '-fsS', '--max-time', '3', `${url}api/health`], { timeoutMs: 5000 })).stdout).dir ?? '' } catch { return '' }
}

// Paseo가 모든 에이전트에 붙이는 `paseo` MCP로 브라우저 탭을 연다. 같은 주소 탭이 있으면 그대로 두고, 꺼진 보드나 이 골의 옛 보드가 남은 탭이면 주소만 옮긴다.
// 다른 골의 보드가 떠 있는 탭은 빼앗지 않는다. 0.3.2까지의 화면(제목이 "… — playmaker")은 주소가 같아도 다시 연다. 그 화면은 부탁을 보여 주지 못한다
// on: 여러 컴퓨터 가운데 골라 열었으면 그 컴퓨터 이름. 다른 컴퓨터에서 보고 있으면 그 탭이 보이지 않는다
async function openPaseoTab($: any, url: string, dir: string): Promise<{ how: 'opened' | 'moved' | 'exists' | 'failed'; on?: string }> {
  // 거절도 오류 표시 없이 {"ok":false,…}로 온다. 열지 못했는데 열었다고 하지 않게 답을 읽는다
  const call = async (tool: string, args: object) => {
    const r = await $.mcp.call('paseo', tool, args)
    const v: any = (() => { try { return JSON.parse(r.content.map((c: any) => (c.type === 'text' ? c.text : '')).join('')) ?? {} } catch { return {} } })()
    return { ok: !r.isError && v.ok !== false, v }
  }
  try {
    const tabs: any[] = (await call('browser_list_tabs', {})).v.result?.tabs ?? []
    let old = tabs.find(t => t.url === url)
    if (old && !/— playmaker$/.test(old.title ?? '')) return { how: 'exists' }
    for (const t of tabs) {
      if (old) break
      const at = /(?:^|[·—] )playmaker$/.test(t.title ?? '') && t.url?.match(/^http:\/\/127\.0\.0\.1:\d+\//)?.[0]
      if (at && ['', dir].includes(await boardAt($, at))) old = t
    }
    if (old) {
      return { how: (await call('browser_navigate', { browserId: old.browserId, url })).ok ? 'moved' : 'failed' }
    }
    let made = await call('browser_new_tab', { url }), on: string | undefined
    const hosts: any[] = made.ok ? [] : made.v.error?.browserHosts ?? []
    if (hosts.length) { // Paseo 앱이 여러 컴퓨터에 열려 있다. 보드 주소는 이 컴퓨터에서만 열리므로 이 컴퓨터의 창을 고른다
      const name = (await $.process.run(['uname', '-n'], { timeoutMs: 3000 })).stdout.trim().replace(/\.local$/, '').toLowerCase()
      const here = hosts.find(h => name && h.canOpenTabs && `${h.label ?? ''}`.toLowerCase().split(' · ')[0] === name)
      if (here) { made = await call('browser_new_tab', { url, browserHostId: here.browserHostId }); on = here.label.split(' · ')[0] }
    }
    return made.ok ? { how: 'opened', on } : { how: 'failed' }
  } catch {
    return { how: 'failed' }
  }
}

// Paseo 짧은 안내 한 줄. 서버나 탭을 못 열면 null
async function webLine($: any, dir: string): Promise<string | null> {
  const w = await startWeb($, dir, 'explicit')
  if ('error' in w) return null
  const { how, on } = await openPaseoTab($, w.url, dir)
  if (how === 'failed') return `보드: [${w.url}](${w.url})`
  return `보드는 ${on ? `${on} 컴퓨터에 열린 ` : ''}Paseo의 playmaker 탭에 있습니다 (${how === 'opened' ? '새로 열었음' : how === 'moved' ? '주소 갱신' : '실시간 갱신 중'}). [${w.url}](${w.url})`
}

async function webText($: any, dir: string, paseo: boolean, mode: 'auto' | 'explicit' = 'explicit'): Promise<string> {
  const w = await startWeb($, dir, mode)
  if ('error' in w) return `웹 보기를 켜지 못했습니다.\n\n\`\`\`\n${w.error}\n\`\`\``
  const tab = paseo ? await openPaseoTab($, w.url, dir) : null
  const where = tab?.how === 'opened' ? `${tab.on ? `${tab.on} 컴퓨터에 열린 ` : ''}Paseo 브라우저 탭에 열었습니다.`
    : tab?.how === 'moved' ? '기존 playmaker 탭을 이 주소로 옮겼습니다.'
    : tab?.how === 'exists' ? 'Paseo 브라우저 탭에 이미 열려 있습니다.'
    : '이 주소를 브라우저 탭으로 열어 두세요.'
  return [
    `**playmaker 웹 보기${w.reused ? ' (이미 켜져 있음)' : ''}**`,
    `[${w.url}](${w.url}) — ${where}`,
    '골 기록이 바뀌면 2초 안에 다시 그립니다. 6시간 동안 아무도 보지 않으면 서버는 저절로 꺼집니다.',
  ].join('\n\n')
}

const noop = () => {}

// 화면을 그 자리가 보이게 움직인다. 이미 보이면 그대로다. 이 기능이 없는 판에서는 아무 일도 하지 않는다
const reveal = ($: any, key: string) => void (async () => { try { await $.ui.scroll({ in: PANE, to: { key } }) } catch { /* 표시만 영향 */ } })()
// 글쇠로 쓰던 중이면 초점까지 옮긴다. 마우스로 눌렀으면 초점은 옮겨지지 않으므로 화면만 움직인다
const goTo = ($: any, key: string, see = key) => { void $.ui.focus({ requestId: PANE, key }).catch(noop); reveal($, see) }

const ICON: Record<TaskState, string> = { todo: '·', doing: '▶', done: '✓', waiting: '⏸' }
const COLOR: Partial<Record<TaskState, string>> = { doing: 'yellow', done: 'green', waiting: 'magenta' }

type Card = { ms: Milestone; task: Task; i: number }

function cardsOf(b: Board, states: TaskState[]): Card[] {
  return b.milestones.flatMap(ms => ms.tasks.map((task, i) => ({ ms, task, i })).filter(c => states.includes(c.task.state)))
}

// 한눈에 화면의 버튼. 자기 것이면 true
async function glancePress($: any, el: string): Promise<boolean> {
  const b = await read($, board)
  if (!b) return false
  const pick = el.match(/^p:(\d+):(\d+)$/)
  if (pick) {
    const a = b.asks[Number(pick[1])]
    const label = a?.answers[Number(pick[2])]?.label
    if (a?.open && label && !(await read($, pending))) {
      const k = askKey(b, a)
      const off = (await read($, picks))[k] === label // 고른 답을 다시 누르면 푼다
      await update($, picks, p => { const { [k]: _, ...rest } = p; return off ? rest : { ...rest, [k]: label } })
      await update($, care, () => false)
      if (!off) reveal($, 'send')
    }
    return true
  }
  if (el === 'send') {
    const p = await read($, picks)
    if (chosen(b, p).some(x => x.why)) { await update($, care, () => true); goTo($, 'back', 'care') } else await sendAnswers($)
    return true
  }
  if (el === 'go') { await sendAnswers($); return true }
  if (el === 'back') {
    await update($, care, () => false)
    const all = chosen(b, await read($, picks))
    const got = all.find(x => x.why) ?? all[0]
    if (got) goTo($, `p:${b.asks.indexOf(got.a)}:${got.a.answers.findIndex(x => x.label === got.label)}`)
    return true
  }
  if (el === 'free') { await update($, pending, () => null); return true }
  if (el === 'still') { await sendOrder($, { kind: 'still' }); return true }
  if (el === 'explain') { await sendOrder($, { kind: 'explain' }); return true }
  const about = el.match(/^(still|explain|look|s):(\d+)$/)
  if (!about) return false
  const n = Number(about[2])
  if (about[1] === 's') await update($, unfolded, was => (was === n ? null : n))
  else if (about[1] === 'look') await sendOrder($, { kind: 'look', i: n, on: b.checks[n]?.text ?? '' })
  else await sendOrder($, { kind: about[1] as 'still' | 'explain', n, id: b.asks[n]?.id })
  return true
}

const STEP: Record<Step['state'], { icon: string; color?: string }> = {
  done: { icon: '✓', color: 'green' }, mine: { icon: '●', color: 'magenta' }, sent: { icon: '▶', color: 'cyan' }, stopped: { icon: '⏸', color: 'yellow' }, now: { icon: '▶', color: 'yellow' }, next: { icon: '·' },
}

// 한눈에: 내 차례 → 확인이 필요한 기록 → 직접 볼 확인 → 지금 단계 → 어디까지 왔나. 웹 보드와 같은 순서다
async function glancePane($: any, ui: any, b: Board, sent: Pending | null, cols: number) {
  const { Box, Text, Button } = ui
  const p = await read($, picks)
  const asking = await read($, care)
  const openStep = await read($, unfolded)
  const asks = openAsks(b)
  const rec = records(b)
  const must = musts(b)
  const see = looks(b)
  const lock = !!sent
  const told = sent?.dir === b.dir ? sent.asks : [] // 이 골에 답을 보낸 부탁
  const answering = told.length > 0
  const row = (key: string, ...kids: any[]) => <Box key={key} flexDirection="row" flexWrap="wrap" columnGap={1}>{kids}</Box>

  const askCard = (a: Ask) => {
    const n = b.asks.indexOf(a)
    const same = commonCaution(a)
    const mine = answering ? sent!.picks[askKey(b, a)] : p[askKey(b, a)]
    return (
      <Box key={`ask-${n}`} flexDirection="column" borderStyle="round" borderColor={answering ? 'gray' : 'magenta'} paddingX={1} marginBottom={1}>
        <Text key="q" bold>{askNo(b, a)}{a.text}</Text>
        {a.why ? <Text key="why">{a.why}</Text> : null}
        {a.how ? <Text key="how">방법: {a.how}</Text> : null}
        {same ? <Text key="same" color="yellow">주의: {same}</Text> : null}
        {a.answers.map((x, j) => (
          <Box key={`an-${j}`} flexDirection="column" marginTop={j === 0 ? 1 : 0}>
            {lock
              ? <Text bold={mine === x.label} dimColor={mine !== x.label} color={mine === x.label ? 'cyan' : undefined}>{mine === x.label ? '● ' : '○ '}{x.label}{x.effect ? `: ${x.effect}` : ''}</Text>
              : <Button key={`p:${n}:${j}`} plain onPress={noop}><Text bold={mine === x.label} color={mine === x.label ? 'cyan' : undefined}>{mine === x.label ? '● ' : '○ '}{x.label}</Text>{x.effect ? <Text dimColor>: {x.effect}</Text> : ''}</Button>}
            {x.caution && !same ? <Text color="yellow">{'  '}{x.caution}</Text> : null}
          </Box>
        ))}
        {a.answers.length ? null : <Text key="none">고를 수 있는 답이 적혀 있지 않습니다. 이 대화에 직접 답해 주세요.</Text>}
        <Box key="foot" flexDirection="row" flexWrap="wrap" columnGap={2} marginTop={1}>
          {dayText(a.date) ? <Text key="day" dimColor>{dayText(a.date)}에 물었습니다</Text> : null}
          {lock ? null : <Button key={`still:${n}`} plain dimColor label="아직 필요한지 확인해 줘" onPress={noop} />}
          {lock ? null : <Button key={`explain:${n}`} plain dimColor label="쉽게 설명해 줘" onPress={noop} />}
        </Box>
      </Box>
    )
  }
  const got = chosen(b, p)
  const rest = asks.length - got.length
  // 보내기 줄은 방금 고른(보냈으면 보낸) 부탁 바로 아래에 둔다. 맨 아래에 두면 부탁이 여럿일 때 화면 밖이라 보이지 않는다
  const order = Object.keys(p)
  const near = answering ? asks.filter(a => told.includes(a.id)).pop() : got.map(x => x.a).sort((x, y) => order.indexOf(askKey(b, x)) - order.indexOf(askKey(b, y))).pop()
  const bar = answering
    ? sent!.queued && !sent!.turnId
      ? <Box key="sentbar" flexDirection="column"><Text color="cyan">보낸 답은 AI가 하던 일을 마치면 전달됩니다. 풀린 부탁은 여기서 사라집니다.</Text><Button key="free" plain dimColor label="기다리지 않고 다시 고르기 (먼저 보낸 답도 그대로 전달됩니다)" onPress={noop} /></Box>
      : <Box key="sentbar" flexDirection="column"><Text color="cyan">보낸 답을 확인하는 중입니다. 풀린 부탁은 여기서 사라집니다.</Text><Button key="free" plain dimColor label="기다리지 않고 다시 고르기" onPress={noop} /></Box>
    : asking && got.length
      ? (
        <Box key="care" flexDirection="column" borderStyle="round" borderColor="yellow" paddingX={1}>
          <Text bold>보내기 전에 한 번만 더 봐 주세요</Text>
          {got.map(x => (
            <Box key={`c-${askKey(b, x.a)}`} flexDirection="column">
              <Text>· {askNo(b, x.a)}{x.a.text} <Text bold>{x.label}</Text></Text>
              {x.why ? <Text color="yellow">{'  '}{x.why}</Text> : null}
            </Box>
          ))}
          {row('carebar', <Button key="go" label={`고른 답 ${got.length}개 보내기`} variant="primary" onPress={noop} />, <Button key="back" label="다시 고르기" onPress={noop} />)}
        </Box>
      )
      : lock ? <Text key="wait" dimColor>먼저 보낸 글(「{sent!.label}」)의 답이 끝나면 고를 수 있습니다.</Text>
        : got.length
          ? row('sendbar', <Button key="send" label={`고른 답 ${got.length}개 보내기`} variant="primary" onPress={noop} />, <Text key="rest" dimColor>{rest ? `${rest}개는 답하지 않은 채로 남습니다. ` : ''}이 대화로 보냅니다.</Text>)
          : <Text key="hint" dimColor>답을 누르면 골라집니다. 여러 개를 골라 한 번에 보낼 수 있습니다.</Text>

  const way = steps(b, told)
  const nowSteps = way.filter(s => s.state === 'now')
  const nextStep = way.find(s => s.state === 'next')
  const push = (await read($, working)) ? '' : nudge(b, !!b.stale)
  const nowCard = (s: Step) => {
    const doing = s.tasks.find(t => t.state === 'doing' && !t.inferred)
    return (
      <Box key={`now-${s.n}`} flexDirection="column" marginBottom={1}>
        <Text bold>{s.name}</Text>
        {s.about ? <Text>{s.about}</Text> : null}
        {s.tasks.length ? <Text dimColor>이 단계의 일 {s.tasks.length}개 중 {s.done}개를 끝냈습니다.{doing ? ` 지금: ${doing.text}` : ''}</Text> : null}
      </Box>
    )
  }
  // 사람이 눈으로 볼 것들. 어떻게 보면 되는지 물을 수 있다
  const lookList = (key: string, title: string, all: Check[], end: string, gap: boolean) => (
    <Box key={key} flexDirection="column" marginTop={gap ? 1 : 0}>
      <Text bold>{title}</Text>
      {all.map(c => (
        <Box key={`see-${b.checks.indexOf(c)}`} flexDirection="column" marginTop={1}>
          <Text>{c.text}</Text>
          {lock ? null : <Button key={`look:${b.checks.indexOf(c)}`} plain dimColor label="어떻게 보면 되는지 알려 줘" onPress={noop} />}
        </Box>
      ))}
      <Text key="end" dimColor>{end}</Text>
    </Box>
  )
  const main = (
    <Box key="main" flexDirection="column" width={cols >= WIDE_GLANCE ? '58%' : '100%'} paddingRight={cols >= WIDE_GLANCE ? 2 : 0}>
      {asks.length ? <Text key="h-mine" bold color={answering ? undefined : 'magenta'}>{answering ? `보낸 답 ${told.length} · 확인하는 중${asks.length > told.length ? ` / 남은 부탁 ${asks.length - told.length}` : ''}` : `내 차례 ${asks.length}`}</Text> : null}
      {asks.flatMap((a, i) => (a === near ? [askCard(a), <Box key="near" flexDirection="column" marginBottom={i < asks.length - 1 ? 1 : 0}>{bar}</Box>] : [askCard(a)]))}
      {(asks.length || answering) && !near ? bar : null}
      {rec.length ? (
        <Box key="rec" flexDirection="column" marginTop={asks.length ? 1 : 0}>
          <Text bold>확인이 필요한 기록 {rec.length}</Text>
          <Text>AI가 작업하며 남긴 글입니다. 답하실 것이 있는지는 이 글만 보고 알 수 없습니다.</Text>
          {lock ? null : row('recbar', <Button key="still" label="확인해서 쉽게 알려 줘" variant={asks.length ? undefined : 'primary'} onPress={noop} />)}
          {rec.slice(0, 5).map((r, i) => <Text key={`r-${i}`} dimColor wrap="truncate-end">· {r}</Text>)}
          {rec.length > 5 ? <Text key="r-more" dimColor>외 {rec.length - 5}건</Text> : null}
        </Box>
      ) : null}
      {must.length ? lookList('must', `직접 보셔야 끝나는 확인 ${must.length}`, must, '보신 결과를 이 대화에 적어 주시면 표시하고 마무리합니다.', asks.length + rec.length > 0) : null}
      {asks.length || rec.length || must.length ? null : see.length ? lookList('see', `직접 봐 주시면 좋은 것 ${see.length}`, see, '보시고 이상한 점이 있으면 이 대화에 적어 주세요.', false) : (
        <Box key="now" flexDirection="column">
          <Text bold>{nowSteps.length ? '지금 단계' : nextStep ? '다음 단계' : b.allDone ? '다 끝났습니다' : '지금'}</Text>
          {(nowSteps.length ? nowSteps : nextStep ? [nextStep] : []).map(nowCard)}
          {nowSteps.length || nextStep ? null : <Text key="rest">{restLine(b)}</Text>}
          {acceptanceLine(b) && !nowSteps.length && !nextStep ? <Text key="ac" dimColor>{acceptanceLine(b)}</Text> : null}
          {push ? <Text key="push" color="yellow">{push}</Text> : null}
          {nowSteps.length && !lock ? <Button key="explain" plain dimColor label="쉽게 설명해 줘" onPress={noop} /> : null}
        </Box>
      )}
    </Box>
  )
  const path = (
    <Box key="way" flexDirection="column" width={cols >= WIDE_GLANCE ? '42%' : '100%'} marginTop={cols >= WIDE_GLANCE ? 0 : 1}>
      <Text bold>어디까지 왔나</Text>
      {way.map(s => {
        const st = STEP[s.state]
        return (
          <Box key={`st-${s.n}`} flexDirection="column">
            <Button key={`s:${s.n}`} plain onPress={noop}><Text color={st.color} dimColor={s.state === 'next'}>{st.icon} {s.n}. {s.name}</Text>{s.tag ? <Text color={st.color}> ({s.tag})</Text> : ''}</Button>
            {openStep === s.n ? (
              <Box key="in" flexDirection="column" paddingLeft={3}>
                {s.about ? <Text key="ab">{s.about}</Text> : null}
                {s.tasks.map((t, i) => <Text key={`tk-${i}`} dimColor>{ICON[t.state]} {t.text}</Text>)}
              </Box>
            ) : null}
          </Box>
        )
      })}
      {b.goal ? <Text key="goal" dimColor>⚑ {b.allDone ? '이제 이렇게 됩니다' : '다 되면'}: {b.goal}</Text> : null}
    </Box>
  )
  return cols >= WIDE_GLANCE ? <Box key="glance" flexDirection="row">{main}{path}</Box> : <Box key="glance" flexDirection="column">{main}{path}</Box>
}

// 작업판: 상태별 3열 또는 마일스톤별 체크리스트
async function workPane($: any, ui: any, b: Board, sent: Pending | null, cols: number) {
  const { Box, Text, Button, Input, Link } = ui
  const mode = await read($, view)
  const open = await read($, expandDone)
  const sel = await read($, selected)
  const link = await read($, webUrl)
  const web = link?.dir === b.dir ? link.url : null
  const wide = cols >= WIDE
  const asks = openAsks(b)
  const told = sent?.dir === b.dir ? sent.asks : []
  const isOpen = (ms: Milestone, i: number) => sel?.key === `${ms.id}:${refOf(ms, i)}` && (!!ms.tasks[i]?.id || sel.on === ms.tasks[i]?.text)
  // 펼친 카드 아래 행동 줄
  const actionRow = (ms: Milestone, t: Task, i: number) => {
    if (!sel || !isOpen(ms, i)) return null
    if (sent) return <Text key="ar" color="cyan" wrap="truncate-end">{`   ↗ 먼저 보낸 글(「${sent.label}」)의 답이 끝나면 보낼 수 있습니다`}</Text>
    const at = `${ms.id}:${refOf(ms, i)}`
    const mine = asks.find(a => a.taskId && a.taskId === taskId(ms, t, i))
    return (
      <Box key="ar" flexDirection="column" paddingLeft={3} marginBottom={1}>
        {mine ? <Text key="mine" color="magenta">이 작업은 내 답을 기다립니다. 한눈에 화면에서 답해 주세요: {mine.text}</Text> : null}
        <Box key="arb" flexDirection="row" flexWrap="wrap" columnGap={1}>
          {actionsFor(b, t.state).map((o, j) => <Button key={`a:${at}:${j}`} label={o[0]} variant={j === 0 ? 'primary' : undefined} onPress={noop} />)}
          <Button key={`w:${at}`} label="직접 쓰기…" onPress={noop} />
          <Button key={`x:${at}`} label="닫기" dimColor onPress={noop} />
        </Box>
        {sel.compose ? <Input key={`in:${at}`} placeholder="이 작업에 대해 세션에 보낼 말" submitLabel="보내기" autoFocus onSubmit={noop} /> : null}
      </Box>
    )
  }
  const card = (x: Card) => (
    <Box key={`cb-${x.ms.id}-${x.i}`} flexDirection="column">
      <Button key={`t:${x.ms.id}:${refOf(x.ms, x.i)}`} plain onPress={noop}>
        <Text wrap="truncate-end" color={COLOR[x.task.state]} dimColor={x.task.inferred && x.task.state !== 'done'} bold={isOpen(x.ms, x.i)}>
          {ICON[x.task.state]} [M{x.ms.id}] {x.task.text}
        </Text>
      </Button>
      {actionRow(x.ms, x.task, x.i)}
    </Box>
  )
  const column = (key: string, label: string, cards: Card[], width: string) => (
    <Box key={key} flexDirection="column" width={width} paddingRight={1} marginBottom={wide ? 0 : 1}>
      <Text bold>{label} ({cards.length})</Text>
      {cards.length === 0 ? <Text dimColor>없음</Text> : cards.slice(0, CAP).map(card)}
      {cards.length > CAP ? <Text dimColor>… 외 {cards.length - CAP}건</Text> : null}
    </Box>
  )
  const doneColumn = (width: string) => {
    const done = cardsOf(b, ['done'])
    if (open) return column('done', '완료', done, width)
    const per = b.milestones.map(ms => ({ ms, n: ms.tasks.filter(t => t.state === 'done').length })).filter(x => x.n > 0)
    return (
      <Box key="done" flexDirection="column" width={width}>
        <Text bold>완료 ({done.length})</Text>
        {per.length === 0 ? <Text dimColor>아직 없음</Text> : per.map(x => (
          <Text key={`dn-${x.ms.id}`} color="green">✓ M{x.ms.id} {x.n}건{x.ms.status === 'done' ? '' : ' (진행 중)'}</Text>
        ))}
      </Box>
    )
  }
  const doing = cardsOf(b, ['doing', 'waiting']).sort((x, y) => (x.task.state === 'waiting' ? 1 : 0) - (y.task.state === 'waiting' ? 1 : 0))
  const todo = cardsOf(b, ['todo'])
  const byState = wide ? (
    <Box key="cols" flexDirection="row">
      {column('todo', '대기', todo, '33%')}
      {column('doing', '진행', doing, '34%')}
      {doneColumn('33%')}
    </Box>
  ) : (
    <Box key="cols" flexDirection="column">
      {column('doing', '진행', doing, '100%')}
      {column('todo', '대기', todo, '100%')}
      {doneColumn('100%')}
    </Box>
  )
  const byMilestone = (
    <Box key="ms" flexDirection="column">
      {b.milestones.map(ms => {
        const n = ms.tasks.filter(t => t.state === 'done').length
        const head = ms.status === 'done' ? '✓' : ms.status === 'current' ? (ms.waiting ? '⏸' : '▶') : '·'
        const fold = ms.status === 'done' && !open
        return (
          <Box key={`m-${ms.id}`} flexDirection="column" marginBottom={1}>
            <Text bold color={ms.status === 'current' ? 'yellow' : ms.status === 'done' ? 'green' : undefined}>
              {head} M{ms.id} {ms.name} ({n}/{ms.tasks.length})
            </Text>
            {about(ms) ? <Text dimColor wrap="truncate-end">{'  '}{about(ms)}</Text> : null}
            {fold ? null : ms.tasks.map((t, i) => (
              <Box key={`mb-${ms.id}-${i}`} flexDirection="column">
                <Button key={`t:${ms.id}:${refOf(ms, i)}`} plain onPress={noop}>
                  <Text wrap="truncate-end" color={COLOR[t.state]} dimColor={t.inferred && t.state !== 'done'} bold={isOpen(ms, i)}>
                    {'  '}{t.state === 'done' ? '[x]' : t.state === 'doing' ? '[>]' : t.state === 'waiting' ? '[!]' : '[ ]'} {t.id ? `${t.id}: ` : ''}{t.text}
                  </Text>
                </Button>
                {actionRow(ms, t, i)}
              </Box>
            ))}
          </Box>
        )
      })}
    </Box>
  )
  const info = [b.loop ? loopInfo(b.loop) : '', acceptanceLine(b), b.failed ? `실패 시도 ${b.failed}건` : ''].filter(Boolean).join(' · ')
  return (
    <Box key="workpane" flexDirection="column">
      {asks.length ? <Button key="glance2" plain onPress={() => update($, screen, () => 'glance')}>{told.length ? <Text>보낸 답 {told.length} · 확인하는 중</Text> : <Text color="magenta" bold>내 차례 {asks.length}</Text>}<Text>{told.length ? '' : ' · 답을 기다리는 부탁이 있습니다'} · 누르면 한눈에 화면으로 갑니다.</Text></Button> : null}
      {info ? <Text key="info" dimColor wrap="truncate-end">{info}</Text> : null}
      {notes(b).map((x, i) => <Text key={`n-${i}`} dimColor>⚠ {x}</Text>)}
      <Box key="tools" flexDirection="row" flexWrap="wrap" columnGap={1} marginBottom={1}>
        <Button key="view" label={mode === 'state' ? '마일스톤별 보기' : '상태별 보기'} onPress={() => update($, view, v => (v === 'state' ? 'milestone' : 'state'))} />
        <Button key="done" label={open ? '완료 접기' : '완료 펼치기'} onPress={() => update($, expandDone, v => !v)} />
      </Box>
      {mode === 'state' ? byState : byMilestone}
      {counts(b).taskTotal > 0 && b.milestones.every(m => m.source === 'legacy') ? (
        <Text key="legacy" dimColor wrap="truncate-end">작업 상태는 마일스톤 기록에서 추정했습니다 (흐린 카드). goaljaby 0.7+는 작업별로 기록합니다.</Text>
      ) : null}
      {b.lastValidation ? <Text key="val" dimColor wrap="truncate-end">최근 검증: {b.lastValidation}</Text> : null}
      {web ? <Box key="weblink" flexDirection="row"><Text dimColor>웹 보드: </Text><Link key="wl" href={web} label={web} /></Box> : null}
      <Text key="tip" dimColor wrap="truncate-end">카드를 누르면 아래에 행동 버튼이 펼쳐집니다 (마우스 또는 Ctrl+X Tab 뒤 화살표·Enter)</Text>
    </Box>
  )
}

// 다른 에이전트가 Paseo로 보낸 명령에는 끝에 꼬리표가 붙는다. 폴더 경로나 골 본문으로 읽지 않게 뗀다
const typed = (args: string) => args.replace(/<paseo-message\b[^>]*\/>/g, '').trim()

// /playmaker 본체. 보드를 연 골 폴더의 스탬프(at)를 함께 돌려줘 폴링 기준을 맞춘다
async function boardCommand($: any, e: any): Promise<{ text: string; at?: string }> {
  const args = typed(e.args)
  const web = /^web(\s|$)/.test(args)
  const dir = await locate($, web ? args.slice(3) : args)
  if (web) {
    if (!dir) return { text: '골 폴더를 찾지 못했습니다. /playmaker web <경로>' }
    return { text: await webText($, dir, await isPaseo($)) }
  }
  if (!dir) return { text: '골 폴더를 찾지 못했습니다. PLAN.md와 PROGRESS.md가 있는 폴더 경로를 인자로 주세요: /playmaker <경로>' }
  const b = await refresh($, dir, true)
  const at = await stamp($, dir)
  await $.ui.open({ id: PANE, title: TITLE, closeOnEscape: true })
  // Paseo: 보드는 옆 웹 탭이 보여 주므로 채팅에는 한 줄 요약과 탭 상태만 남긴다. 웹을 못 켜면 마크다운 보드로 대신한다
  if (await isPaseo($)) {
    const w = await webLine($, dir)
    return { text: w ? [`**${farLine(b)} ${youLine(b)}**`, noteLine(b), w].filter(Boolean).join('\n\n') : summaryText(b), at }
  }
  return { text: summaryText(b), at }
}

// 패널을 닫았을 때: 입력창 위 요약 줄도 내리고, 다시 열면 한눈에부터 보이게 한다
async function closed($: any) {
  await update($, board, b => b && { ...b, show: false })
  if (home) home = { ...home, show: false }
  await update($, selected, () => null)
  await update($, screen, () => 'glance')
}

export const register: Register = on => {
  let last = ''
  let pressedAt = -AGAIN_MS
  let timer: { cancel: () => void } | null = null

  on('session.start', async ($, e, next) => {
    // /playmaker는 commands/playmaker.md가 선언한다. 세션에서 다시 등록하면 목록에 두 번 뜬다
    let dir: string | null = null
    try { dir = await locate($, '') } catch { dir = null }
    if (dir) {
      try {
        const off = await autoOpenOff($) // PLAYMAKER_AUTO_OPEN=0: 읽기와 폴링은 하되 열지·띄우지 않는다
        const b = await refresh($, dir, off ? false : undefined)
        last = await stamp($, dir)
        if (b.active && !off) void $.ui.open({ id: PANE, title: TITLE, closeOnEscape: true })
        // Paseo는 pane을 그리지 않으므로 진행 중인 골이면 웹 보드를 켜고 탭을 연다
        if (b.active && !off && (await isPaseo($))) void webText($, dir, true, 'auto').catch(() => {})
      } catch { /* 첫 읽기 실패 시 보드 없이 시작 */ }
    }
    timer?.cancel()
    timer = $.clock.every(POLL_MS, async () => {
      try {
        const cur = await read($, board)
        if (!cur) {
          const h = home
          home = null // 폴더가 사라졌으면 되풀이해 찾지 않는다
          if (h) await refresh($, h.dir, h.show)
          return
        }
        const s = await stamp($, cur.dir)
        if (s !== last) { last = s; await refresh($, cur.dir) }
        else if (!cur.stale && (await $.clock.now()) - (cur.touched ?? 0) > STALE_MS) await update($, board, b => b && { ...b, stale: true })
        const p = await read($, pending)
        if (p?.loose && Date.now() - p.at > LOOSE_MS) await update($, pending, () => null)
      } catch { /* 이번 주기만 건너뜀 */ }
    })
    return next(e)
  })

  on('tool.call', { tool: ['Read', 'Write', 'Edit'] }, ($: any, e: any, next: any) => {
    const m = e.agentId === undefined ? String(e.file_path ?? '').match(/^(\/.+)\/(goal-command|PLAN|PROGRESS)\.md$/) : null
    if (m) { seen = m[1]!; if (e.tool !== 'Read') hands = seen } // 읽기만 한 골로는 받는 대화를 옮기지 않는다
    return next(e)
  })

  // 보낸 글로 시작한 턴이 끝나면 잠금을 푼다. 하위 에이전트의 턴과 그사이 다른 글로 시작한 턴은 세지 않는다
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      running = e.turnId
      from = ''
      try {
        await update($, working, () => true)
        from = e.text.match(/(?:^|\n)\s*\[playmaker[^\n]*\n골 폴더: (\/[^\n]+)/)?.[1]?.trim() ?? ''
        const p = await read($, pending)
        if (p && !p.turnId && squash(e.text).includes(squash(p.text))) {
          from = p.dir
          // 그사이 다른 골의 보드를 열어 두었어도 그 글의 골을 다시 읽는다. 하던 일이 다듬은 부탁을 받은 쪽이 다룬 것으로 세지 않게
          const b = !p.queued ? null : (await read($, board))?.dir === p.dir ? await refresh($, p.dir).catch(() => null) : (await readGoal($, p.dir).catch(() => null))?.b ?? null
          await update($, pending, was => was && { ...was, turnId: e.turnId, about: b ? reshot(b, was.about) : was.about })
        }
      } catch { /* 잠금 표시만 영향 */ }
    }
    return next(e)
  })
  on('turn.complete', async ($, e, next) => { if (e.agentId === undefined) await finish($, e.turnId); return next(e) })
  on('turn.abort', async ($, e, next) => { await finish($, e.turnId); return next(e) })

  // 창을 닫거나 /clear로 대화가 끝나면 그 대화가 적은 쪽지를 지운다. 다시 연 창에서 제 답을 다른 창의 답으로 듣지 않게
  on('session.end', async ($, e, next) => {
    hands = ''
    const r = await next(e) // 끝날 때 쓸 시간은 모든 플러그인이 나눠 쓴다. 다른 것이 먼저 끝나게 한다
    await noting
    await forget($, e.sessionId)
    return r
  })

  // 사람이 Esc나 패널 테두리의 ×로 닫으면 ✕ 닫기 버튼과 똑같이 입력창 위 요약 줄도 내린다
  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin?.kind === 'person') {
      await closed($)
    }
    return next(e)
  })

  // 패널 누르기. 한눈에: p 답 고르기 · send 보내기 · go 확인하고 보내기 · back 다시 고르기 · still/explain/look 묻기 · s 단계 설명
  // 작업판: t 카드 펼치기/접기 · a 빠른 행동 보내기 · w 직접 쓰기 열기 · x 닫기
  on('ui.press', async ($, e, next) => {
    const mine = e.plugin === 'playmaker' && e.requestId === PANE
    const done = { element: e.element }
    if (mine) {
      // 두 번 누르면 두 번째는 버린다. 그대로 받으면 고른 답이 도로 풀리거나, 방금 열린 확인 상자의 보내기가 읽기도 전에 눌린다
      const now = await $.clock.now()
      const again = Math.abs(now - pressedAt) < AGAIN_MS // 시계가 뒤로 가도 누름을 계속 버리지 않게
      pressedAt = now
      if (again) return done
    }
    if (mine && e.element === 'close') {
      // 패널을 닫고 입력창 위 요약 줄도 내린다. /playmaker로 다시 연다
      await closed($)
      await $.ui.close({ id: PANE })
      return done
    }
    if (mine && e.element === 'web') {
      const b = await read($, board)
      if (!b) return done
      const w = await startWeb($, b.dir, 'explicit')
      if ('error' in w) { $.ui.toast('웹 보기를 켜지 못했습니다. 까닭은 /playmaker web 으로 볼 수 있습니다'); return done }
      try { await $.process.run(['open', w.url], { timeoutMs: 5000 }) } catch { $.ui.toast(`브라우저를 열지 못했습니다: ${w.url}`) }
      return done
    }
    if (mine && (await glancePress($, e.element))) return done
    const m = mine ? e.element.match(/^([tawx]):([^:]+):([^:]+)(?::(\d+))?$/) : null
    if (!m) {
      // 다시 그리기 직전의 버튼이 눌리면 그 손잡이가 이미 사라져 있다: 무시하고 다음 그림을 기다린다
      try { return await next(e) } catch { return done }
    }
    const [, kind, ms = '', ref = '', act] = m
    const key = `${ms}:${ref}`
    if (kind === 't') {
      const was = await read($, selected)
      const tasks = (await read($, board))?.milestones.find(x => x.id === ms)?.tasks ?? []
      const words = (ref.startsWith('#') ? tasks[Number(ref.slice(1))] : tasks.find(t => t.id === ref))?.text ?? ''
      await update($, selected, () => (was?.key === key && (!ref.startsWith('#') || was.on === words) ? null : { key, on: words, compose: false }))
      if (was?.key !== key && !(await read($, pending))) goTo($, `a:${key}:0`)
      return done
    }
    if (kind === 'x') { await update($, selected, () => null); return done }
    if (kind === 'w') {
      await update($, selected, was => ({ key, on: was?.key === key ? was.on : '', compose: true }))
      // 입력칸으로 초점을 옮긴다. 마우스로 눌렀으면 글쇠가 아직 아래 입력창에 있으므로 패널이 먼저 넘겨받는다. 그대로 두면 친 글자가 입력창으로 간다
      await $.ui.open({ id: PANE, title: TITLE, closeOnEscape: true, focus: true }).catch(noop)
      goTo($, `in:${key}`)
      return done
    }
    await sendTask($, ms, ref, { act: Number(act) })
    return done
  })

  // 직접 쓰기 입력칸에서 Enter
  on('ui.input', async ($, e, next) => {
    const m = e.plugin === 'playmaker' && e.requestId === PANE && e.kind === 'submit' ? e.element.match(/^in:([^:]+):([^:]+)$/) : null
    if (!m) return next(e)
    if (!e.value.trim()) return { element: e.element, value: '' }
    const sent = await sendTask($, m[1] ?? '', m[2] ?? '', { text: e.value })
    return { element: e.element, value: sent ? '' : e.value } // 못 보냈으면 쓴 글을 지우지 않는다
  })

  // /goal로 골을 시작하면(골잡이 승인 뒤 자동 /goal 포함) 그 골 폴더의 보드를 연다.
  // /goal clear 같은 관리 명령은 건너뛰고, 보드를 못 열어도 /goal 자체는 그대로 돈다
  on('command.run', { command: 'goal' }, async ($, e, next) => {
    const sent = from // 골이 새 턴을 시작하면 지워지므로 먼저 적어 둔다
    const r = await next(e)
    const args = typed(e.args)
    if (!args || /^(clear|stop|cancel|off|status|pause|resume)$/i.test(args)) return r
    try {
      const { dir, own } = await goalOf($, args, sent)
      if (dir) {
        const b = await refresh($, dir, true)
        last = await stamp($, dir)
        if (!b.allDone) {
          void $.ui.open({ id: PANE, title: TITLE, closeOnEscape: true })
          // 이 골의 /goal을 돌리는 대화가 답을 받을 대화다. 어제 돌리다 쉬는 대화에 연결돼 있어도 이 대화로 옮긴다
          if (await isPaseo($)) void webText($, dir, true, own ? 'explicit' : 'auto').catch(noop)
        }
      }
    } catch { /* 보드는 /playmaker로 따로 열 수 있다 */ }
    return r
  })

  // /playmaker는 commands/playmaker.md로도 선언돼 있어서(세션 시작 전 앱 명령 목록용) 실행 이름이
  // `playmaker:playmaker`로 들어온다. 두 이름 모두 여기서 받아 본문(대체 지시) 대신 보드를 연다
  on('command.run', { command: 'playmaker' }, async ($, e) => { const r = await boardCommand($, e); if (r.at) last = r.at; return { text: r.text } })
  on('command.run', { command: 'playmaker:playmaker' }, async ($, e) => { const r = await boardCommand($, e); if (r.at) last = r.at; return { text: r.text } })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const b = await read($, board)
    if (!b) return <Text dimColor>골 폴더를 찾지 못했습니다. 이 대화에 /playmaker 를 적으면 다시 찾아봅니다.</Text>
    const at = await read($, screen)
    const sent = await read($, pending)
    const cols = e.props.bodyColumns ?? 80
    const told = sent?.dir === b.dir ? sent.asks : []
    const n = openAsks(b).filter(a => !told.includes(a.id)).length
    return (
      <Box flexDirection="column">
        <Text key="name" bold wrap="truncate-end">{b.name}</Text>
        <Text key="far">{farLine(b)}</Text>
        <Text key="you" color={n && !told.length ? 'magenta' : undefined} bold={!!n && !told.length}>{told.length ? '보내신 답을 확인하는 중입니다.' : youLine(b)}</Text>
        {warnings(b).slice(0, 3).map((m, i) => <Text key={`w-${i}`} color="yellow">⚠ {m}</Text>)}
        <Box key="bar" flexDirection="row" flexWrap="wrap" columnGap={1} marginY={1}>
          <Button key="glance" label={`한눈에${n ? ` ${n}` : ''}`} variant={at === 'glance' ? 'primary' : undefined} onPress={() => update($, screen, () => 'glance')} />
          <Button key="work" label="작업판" variant={at === 'work' ? 'primary' : undefined} onPress={() => update($, screen, () => 'work')} />
          <Button key="web" label="브라우저로 열기" onPress={noop} />
          <Button key="close" label="✕ 닫기" role="dismiss" onPress={noop} />
        </Box>
        {sent && !told.length ? (
          <Box key="told" flexDirection="column" marginBottom={1}>
            <Text color="cyan">{`보낸 글: 「${sent.label}」${sent.dir === b.dir ? '' : ' (다른 골)'}. ${sent.queued && !sent.turnId ? 'AI가 하던 일을 마치면 전달되고, ' : ''}답은 이 대화에 나옵니다. 답이 끝나면 다시 보낼 수 있습니다.`}</Text>
            <Button key="free" plain dimColor label="기다리지 않고 다시 보내기" onPress={noop} />
          </Box>
        ) : null}
        {at === 'glance' ? await glancePane($, ui, b, sent, cols) : await workPane($, ui, b, sent, cols)}
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const b = await read($, board)
    if (!b || !b.show) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const p = await read($, pending)
    const sent = p?.dir === b.dir ? p.asks : []
    const note = noteLine(b, sent)
    const mine = openAsks(b).length > 0 && !sent.length
    return (
      <Box flexDirection="column">
        <Text dimColor wrap="truncate-end">{[summaryLine(b, sent), b.loop ? loopInfo(b.loop) : ''].filter(Boolean).join(' · ')}</Text>
        {note ? <Text color={mine ? 'magenta' : undefined} bold={mine} dimColor={!mine} wrap="truncate-end">{note}</Text> : null}
        {await next(e)}
      </Box>
    )
  })
}
