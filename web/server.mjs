#!/usr/bin/env node
// playmaker 웹 보드 — 화면을 그리지 않는 호스트(Paseo 등)용 실시간 화면.
// 의존성 없음. 127.0.0.1에만 열고, 시작할 때 받은 골 폴더 하나의 기록(PLAN.md·PROGRESS.md·VALIDATION.md·acceptance.json·goal-command.md)과
// 그 골의 LOOP.md만 읽는다(쓰지 않는다).
// 사용: node server.mjs --dir <골 폴더> [--port 4777] [--port-file <경로>] [--saved <주소를 적어 둘 경로>] [--paseo <paseo CLI> --project <에이전트 cwd> --agent <켠 세션 ID> --link <글을 받을 대화 ID>]
// Codex: --codex <codex CLI> --thread <Codex 스레드 ID> 를 주면 보내는 글을 `codex queue --thread <ID> --message <text>`로 넣는다.
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { acceptanceLine, actionsFor, askNo, commonCaution, compose, dayText, face, farLine, handled, loopFor, loopInfo, looks, musts, notes, nudge, readBoard, records, restLine, steps, summaryLine, warnings, whyConfirm, youLine } from '../hooks/parse.ts'

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
)
const DIR = resolve(args.dir ?? process.cwd())
const PASEO = args.paseo || ''
const CODEX = args.codex || ''
const THREAD = args.thread || ''
const CODEX_ON = !!(CODEX && THREAD)
const HOST = CODEX_ON ? 'codex' : PASEO ? 'paseo' : 'none'
const VERSION = JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8')).version
const CODEX_LINK = CODEX_ON ? { id: THREAD, name: `Codex ${THREAD.slice(0, 8)}`, status: 'unknown', host: 'codex' } : null
const PROJECT = args.project ? resolve(args.project) : ''
const TOKEN = randomBytes(16).toString('hex') // 이 페이지에서 온 요청만 메시지를 보낼 수 있게
const BOOT = randomBytes(4).toString('hex') // 서버가 새로 떴는지 열린 탭이 알아보는 값
const IDLE_MS = Number(args['idle-ms'] ?? 6 * 3600 * 1000) // 6시간 아무도 안 보면 스스로 종료
const MAX_TEXT = 20_000 // 직접 쓴 글의 한도. 넘으면 자르지 않고 알린다
let lastHit = Date.now()
let port = Number(args.port ?? 4777)
let link = args.link || args.agent ? { agentId: args.link || args.agent, by: 'start' } : null
const fromClaude = new Set(args.agent ? [args.agent] : []) // 이 서버를 켜거나 이어받은 Claude Code 세션
const sent = [] // 보낸 글 기록 (최근 30건, 메모리에만)

const optional = name => (existsSync(join(DIR, name)) ? readFileSync(join(DIR, name), 'utf8') : undefined)

// 이 골의 insane-loop 저널: 골 폴더 → 위로 2단계. 다른 골의 것은 건너뛴다. 못 읽으면 null(루프 표시만 빠진다)
function loop() {
  try {
    for (const d of new Set([DIR, dirname(DIR), dirname(dirname(DIR))])) {
      const p = join(d, 'LOOP.md')
      const l = existsSync(p) ? loopFor(readFileSync(p, 'utf8'), d, DIR) : null
      if (l) return l
    }
  } catch { /* 루프 표시 없이 보드만 */ }
  return null
}

function board() {
  return readBoard(DIR, {
    plan: readFileSync(join(DIR, 'PLAN.md'), 'utf8'),
    progress: readFileSync(join(DIR, 'PROGRESS.md'), 'utf8'),
    validation: optional('VALIDATION.md'),
    acceptance: optional('acceptance.json'),
    goalCommand: optional('goal-command.md'),
    loop: loop(),
  })
}

// 페이지에 보내는 것. 파일이 그대로면 글자 하나 다르지 않아야 한다(화면을 다시 그리지 않게) — 지금 시각을 넣지 않는다.
// told: 답을 보내고 확인을 기다리는 부탁 번호
function view(b, told) {
  const check = c => ({ ...c, i: b.checks.indexOf(c) })
  return {
    ...b,
    touched: Math.max(statSync(join(DIR, 'PLAN.md')).mtimeMs, statSync(join(DIR, 'PROGRESS.md')).mtimeMs),
    summary: summaryLine(b, told),
    far: farLine(b),
    you: youLine(b),
    rest: restLine(b),
    nudges: [nudge(b, false), nudge(b, true)], // 받는 대화가 쉬고 있을 때 쓰는 말: 방금까지 일했을 때, 한동안 그대로일 때
    steps: steps(b, told),
    records: records(b),
    openAsks: b.asks.flatMap((a, n) => (a.open ? [{ ...a, n, no: askNo(b, a), day: dayText(a.date), common: commonCaution(a), on: face(a), answers: a.answers.map(x => ({ ...x, confirm: whyConfirm(a, x.label) })) }] : [])),
    musts: musts(b).map(check),
    looks: looks(b).map(check),
    warnings: warnings(b),
    notes: notes(b),
    actions: Object.fromEntries(['todo', 'doing', 'waiting', 'done'].map(s => [s, actionsFor(b, s).map(a => a[0])])),
    acceptanceLine: acceptanceLine(b),
    loopInfo: b.loop ? loopInfo(b.loop) : '',
    blockedGate: '플레이메이커가 새 판으로 바뀌었습니다. 이 탭을 새로 고침해 주세요.', // 0.3.2까지의 화면만 그리는 칸이다. 그 화면은 부탁을 보여 주지 못한다
  }
}

// 화면에 그대로 보여 줄 말. 그 밖의 오류는 원문을 로그에만 적고 화면에는 무엇을 하면 되는지를 쉬운 말로 알린다
const say = text => Object.assign(new Error(text), { say: true })
let logged = ''
function plain(e, otherwise) {
  if (e?.say) return e.message
  const raw = String(e?.stack ?? e)
  if (raw !== logged) { logged = raw; console.error(new Date().toISOString(), raw) } // 2초마다 같은 오류가 쌓이지 않게
  return e?.code === 'ENOENT' ? `골 폴더에서 PLAN.md나 PROGRESS.md를 찾지 못했습니다. 폴더를 옮겼으면 대화에 ${CODEX_ON ? '새 폴더 경로와 함께 "골 보드 켜 줘"라고' : '/playmaker web 뒤에 새 폴더 경로를 붙여'} 적어 주세요.` : otherwise
}

// late: 시간이 다 돼 멈춘 명령. 일이 됐는지는 알 수 없다
const run = (cmd, argv, ms = 8000, env = process.env) => new Promise((ok, fail) =>
  execFile(cmd, argv, { timeout: ms, maxBuffer: 8 << 20, env }, (e, out, err) => (e ? fail(Object.assign(new Error(String(err || e.message).trim().slice(0, 300)), { late: !!e.killed, err: String(err) })) : ok(out))))

// 골을 다시 시작하는 방법은 받는 세션에 따라 다르다
const hostOf = a => (fromClaude.has(a.id) ? 'claude'
  : /^codex(?:\/|$)/i.test(a.provider ?? '') ? 'codex'
  : /^(?:opencode|copilot|gemini|cursor|pi|omp|amp|grok|kiro|qwen|kimi)(?:\/|$)/i.test(a.provider ?? '') ? 'other'
  : 'claude')

// 같은 프로젝트에서 도는 Paseo 세션 목록. `paseo ls`는 부를 때마다 node 프로세스를 새로 띄우므로,
// 메시지를 보내거나 연결을 바꾼 뒤 2분만 4초 간격으로 보고, 답을 기다리는 동안은 10초, 그 밖에는 30초 간격으로 본다.
let agentsCache = { at: 0, list: [] }
let activeUntil = 0
const watchClosely = () => { activeUntil = Date.now() + 120_000; agentsCache.at = 0 }
const linked = a => !!link && (a.id === link.agentId || a.id.startsWith(link.agentId) || a.shortId === link.agentId)
// 한 번에 하나만 묻고 모두 그 답을 쓴다. 늦게 온 옛 목록이 새 목록을 덮지 않게
let asking = null
const agents = () => (asking ??= readAgents().finally(() => { asking = null }))
async function readAgents() {
  if (!PASEO) return []
  const every = agentsCache.failed || Date.now() < activeUntil ? 4000 : lock ? 10_000 : 30_000
  if (Date.now() - agentsCache.at < every) return agentsCache.list
  try {
    const all = JSON.parse(await run(PASEO, ['ls', '--json']))
    const home = homedir()
    const mine = all.filter(a => {
      if (linked(a) || a.id === lock?.agent) return true // 연결된 대화와 답을 기다리는 대화는 다른 폴더에 있거나 한 시간 쉬어 닫혀도 그대로 둔다. 글을 보내면 Paseo가 다시 깨운다
      if (a.status === 'closed') return false
      const cwd = resolve(String(a.cwd ?? '').replace(/^~(?=\/|$)/, home))
      return PROJECT ? cwd === PROJECT : DIR === cwd || DIR.startsWith(cwd + '/')
    })
    agentsCache = { at: Date.now(), list: mine.map(a => ({ id: a.id, shortId: a.shortId, name: a.name, status: a.status, host: hostOf(a), saidAt: Date.parse(a.lastUserMessageAt ?? '') || 0, movedAt: Date.parse(a.updatedAt ?? '') || 0 })) }
  } catch { agentsCache = { ...agentsCache, at: Date.now(), failed: true } } // 못 읽었으면 4초 뒤에 다시 묻는다
  return agentsCache.list
}

const publicLink = a => ({ id: a.id, name: a.name, status: a.status, host: a.host })

async function linkInfo() {
  if (CODEX_ON) return { host: HOST, link: publicLink(CODEX_LINK), agents: [] }
  const list = await agents()
  const cur = list.find(linked)
  return { host: HOST, link: cur ? publicLink(cur) : null, agents: list.map(publicLink) }
}

function setLink(agentId, mode) {
  if (!agentId) return
  if (mode !== 'user') fromClaude.add(agentId)
  // auto(세션 시작): 연결이 없거나 연결된 세션이 사라졌을 때만. explicit(/playmaker)·user(화면에서 선택): 항상 바꾼다
  if (mode === 'auto' && link && (agentsCache.failed || agentsCache.list.some(linked))) return // 목록을 못 읽었으면 사라졌다고 보지 않는다
  link = { agentId, by: mode }
  agentsCache.at = 0
}

// ── 보낸 뒤 잠금 ─────────────
// 보낸 글의 답이 끝날 때까지 새로 보내지 않는다(반대 지시가 이어서 들어가는 것 방지).
// "끝났다"고 말하는 것은 끝난 것을 본 때뿐이다: 보낸 부탁이 기록에서 풀렸거나(settled) 아직인 까닭이 적혔거나(checked), 세션이 일하다 멈춘 것을 보았을 때(ended·failed).
// 알 수 없으면(Codex, 이미 일하던 세션에 끼워 넣은 질문, 건너갔는지 확인하지 못한 답) 답을 보낸 것은 계속 잠그고, 묻기만 한 것은 1분 뒤 풀되 끝났다고 말하지 않는다(unknown).
// 일하던 대화가 닫혔으면(Paseo가 다시 켜짐) 답을 마쳤는지 알 수 없다(closed).
const WAIT_MS = Number(args['wait-ms'] ?? 60_000)
let lock = null
let ended = null

function release(how) {
  ended = { label: lock.label, to: lock.to, at: lock.at, unsure: lock.unsure, how, endedAt: Date.now() }
  lock = null
}

// 기록만 보고 아는 것. Codex와 이미 일하던 대화, 건너갔는지 모르는 답은 받은 쪽이 읽었는지 알 수 없다(null)
function checkRecord(b) {
  if (lock && !lock.sending && handled(b, lock.about, CODEX_ON || lock.unsure || lock.wasRunning ? null : true)) release(b.asks.some(a => a.open && lock.about.some(p => p.id === a.id)) ? 'checked' : 'settled')
  if (CODEX_ON && lock && !lock.sending && !lock.picks.length && Date.now() - lock.from > WAIT_MS) release('unknown') // 묻기만 한 글을 기다린다고 다른 대화에서 새 보드를 못 켜지 않게
}

// 보는 화면이 없는 동안에도 이미 풀린 답을 기다리고 있지 않게
function recheck() {
  try { if (lock) checkRecord(board()) } catch { /* 기록을 쓰는 중이면 다음 번에 */ }
}

function checkLock(b, list) {
  checkRecord(b)
  if (!lock || lock.sending) return
  const waited = Date.now() - lock.from // 건네는 데 걸린 시간은 빼고 센다
  if (CODEX_ON) return
  const a = list.find(x => x.id === lock.agent)
  if (!a) { if (!agentsCache.failed) release('gone'); return }
  if (a.status === 'initializing') return // 깨어나는 중이다. 아직 일한 것이 아니다
  if (a.status === 'running') {
    lock.seen = true
    if (lock.wasRunning && !lock.picks.length && waited > WAIT_MS) release('unknown')
    return
  }
  // 4초 간격 사이에 시작하고 끝난 짧은 답: 이 글이 도착한 뒤에 세션이 움직였고, 보낸 지 5초 넘어 읽은 목록에서 쉬고 있다.
  // 건너갔는지 모르는 답이나 닫혀 있는 대화는 깨어나는 중일 수 있으므로 이렇게 짐작하지 않는다
  const quick = !lock.unsure && !agentsCache.failed && a.status !== 'closed' && a.saidAt >= lock.at - 5000 && a.movedAt > a.saidAt && agentsCache.at - lock.at > 5000
  if (lock.seen || quick) return release(a.status === 'error' ? 'failed' : a.status === 'closed' ? 'closed' : 'ended')
  if (waited > WAIT_MS && !(lock.picks.length && (lock.unsure || agentsCache.failed))) release('unknown')
}

const SEND_MS = Number(args['send-ms'] ?? 60_000) // Paseo는 받는 대화가 일을 시작해야 돌아온다. 쉬던 대화를 깨우면 십몇 초가 걸리기도 한다
async function deliver(to, text) {
  if (CODEX_ON) return run(CODEX, ['queue', '--thread', THREAD, '--message', text], SEND_MS)
  const argv = ['send', to.id, '--no-wait', '--json', '--prompt', text]
  // 화면에서 사람이 누른 글이다. 이 서버는 세션이 띄워서 그 세션의 PASEO_AGENT_ID를 물려받았는데, 그대로 두면
  // "다른 에이전트의 메시지"로 도착해 사람의 승인으로 쳐 주지 않는다. 사람이 보낸 글의 기본 동작(하던 일을 끊음)은 쓰지 않는다
  const { PASEO_AGENT_ID: _, ...person } = process.env
  try {
    return await run(PASEO, [...argv, '--behavior', 'steer'], SEND_MS, person)
  } catch (e) {
    if (e.late || !/unknown option/i.test(e.err)) throw e
    return run(PASEO, argv, SEND_MS) // --behavior가 없는 옛 Paseo
  }
}

// shown: 누를 때 화면에 보이던 받는 대화
async function send(order, shown) {
  const wait = () => { if (lock) throw say(`먼저 보낸 글(「${lock.label}」)의 답을 기다리는 중이라 보내지 않았습니다.`) }
  wait()
  agentsCache.at = 0 // 30초 전 목록이 아니라 지금 상태를 보고 보낸다
  const info = await linkInfo()
  if (!info.link) throw say('연결된 대화가 없어 보내지 않았습니다. 받을 대화를 골라 주세요.')
  if (shown && shown !== info.link.id) throw say(`그사이 받는 곳이 「${info.link.name}」 대화로 바뀌어 보내지 않았습니다. 받는 곳을 보고 다시 눌러 주세요.`)
  const made = compose(board(), order, info.link.host)
  if ('error' in made) throw say(made.error)
  wait()
  lock = { label: made.label, to: info.link.name, agent: info.link.id, at: Date.now(), from: Date.now(), picks: order.kind === 'answer' ? order.picks.map(p => ({ id: p.id, label: p.label })) : [], about: made.about, wasRunning: info.link.status === 'running', seen: false, sending: true, unsure: false }
  try { await deliver(info.link, made.text) } catch (e) {
    plain(e)
    // 시간이 다 돼 멈춘 것이면 이미 건너갔을 수 있다. 잠금을 두고, 받는 대화를 먼저 보게 한다
    if (!e.late) { lock = null; throw say(`보내지 못했습니다. ${CODEX_ON ? 'Codex 대화가 열려 있는지' : 'Paseo가 켜져 있는지'} 본 뒤 다시 눌러 주세요.`) }
    lock.unsure = true
  }
  lock.sending = false
  lock.from = Date.now()
  const { unsure } = lock
  ended = null
  watchClosely()
  sent.unshift({ at: lock.at, to: info.link.name, task: made.task, label: made.label, note: order.kind === 'task' && order.act === undefined ? order.text : '' })
  sent.length = Math.min(sent.length, 30)
  return { to: info.link.name, unsure }
}

// 아직 보내는 중이면 잠긴 것으로 알리지 않는다. 화면이 "보냈습니다"라고 먼저 말하지 않게
const publicLock = () => (lock && !lock.sending ? { label: lock.label, to: lock.to, at: lock.at, picks: lock.picks, unsure: lock.unsure } : null)

function body(req) {
  return new Promise((ok, fail) => {
    let s = ''
    req.setEncoding('utf8') // 조각 사이에 걸친 한글이 깨지지 않게
    req.on('data', c => { s += c; if (s.length > 256 << 10) { fail(new Error('too large')); req.destroy() } })
    req.on('end', () => { try { ok(s ? JSON.parse(s) : {}) } catch (e) { fail(e) } })
  })
}

// 페이지가 보낸 주문을 아는 모양으로만 옮긴다. on과 label은 누를 때 화면에 보이던 글이다
function orderOf(v) {
  const num = x => (Number.isInteger(x) && x >= 0 ? x : undefined)
  const str = x => (typeof x === 'string' ? x : undefined)
  if (v.kind === 'answer') return { kind: 'answer', picks: (Array.isArray(v.picks) ? v.picks : []).slice(0, 50).map(p => ({ n: num(p?.n), id: String(p?.id ?? ''), label: String(p?.label ?? ''), on: str(p?.on) })) }
  if (v.kind === 'still' || v.kind === 'explain') return { kind: v.kind, n: num(v.n), id: str(v.id) }
  if (v.kind === 'look') return { kind: 'look', i: num(v.i) ?? -1, on: str(v.on) }
  if (v.kind === 'task') return { kind: 'task', ms: String(v.ms ?? ''), i: num(v.i) ?? -1, act: num(v.act), label: str(v.label), text: str(v.text), on: str(v.on) }
  throw say('알 수 없는 요청입니다.')
}

// 이 컴퓨터를 가리키는 이름으로 온 요청만 받는다. 다른 도메인이 127.0.0.1을 가리키게 해 골 기록과 토큰을 읽어 가지 못하게
const local = host => /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host)

// 쓰기 요청 검사: 이 서버가 내준 토큰 + 같은 출처(다른 웹페이지가 몰래 보내는 것 차단)
function allowed(req) {
  const origin = req.headers.origin
  if (origin && origin !== `http://${req.headers.host}`) return false
  return req.headers['x-playmaker-token'] === TOKEN
}

const LOGO = readFileSync(new URL('../assets/logo.svg', import.meta.url))
const PAGE = readFileSync(new URL('./page.html', import.meta.url), 'utf8').replace('__TOKEN__', TOKEN).replace('__BOOT__', BOOT).replace('__DIR__', () => JSON.stringify(DIR).replace(/</g, '\\u003c'))

const json = (res, code, v) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(v)) }

const server = createServer(async (req, res) => {
  lastHit = Date.now()
  try {
    const url = new URL(req.url ?? '/', 'http://x')
    if (!local(String(req.headers.host ?? ''))) { res.writeHead(302, { location: `http://127.0.0.1:${port}/` }); return res.end() }
    if (url.pathname === '/api/health') recheck()
    if (url.pathname === '/api/health') return json(res, 200, { ok: true, app: 'playmaker', v: VERSION, host: HOST, thread: THREAD, to: CODEX_ON ? '' : link?.agentId ?? '', dir: DIR, busy: !!lock }) // busy: 답을 건네는 중이거나 기다리는 중. 이때는 새 판이 떠도 바꾸지 않는다
    if (url.pathname === '/api/board') {
      try {
        const b = board()
        const info = await linkInfo()
        checkLock(b, agentsCache.list)
        const now = publicLock()
        return json(res, 200, { boot: BOOT, ...view(b, now?.picks.map(p => p.id) ?? []), ...info, lock: now, ended, sent })
      } catch (e) { return json(res, 200, { boot: BOOT, dir: DIR, host: HOST, error: plain(e, '골 기록을 읽지 못했습니다. 저절로 다시 읽어 봅니다.') }) }
    }
    if (req.method === 'POST' && ['/api/link', '/api/send', '/api/compose', '/api/unlock', '/api/quit'].includes(url.pathname)) {
      if (!allowed(req)) return json(res, 403, { error: '보드가 새로 켜졌습니다. 이 탭을 새로 고침해 주세요' })
      const v = await body(req)
      if (url.pathname === '/api/quit' && v.idle && lock) return json(res, 409, { error: '답을 기다리는 중입니다' })
      if (url.pathname === '/api/quit') { json(res, 200, { ok: true }); const bye = () => (lock?.sending ? setTimeout(bye, 100) : process.exit(0)); setTimeout(bye, 50); return } // 건네는 중이면 화면이 결과를 받은 뒤에 꺼진다
      if (url.pathname === '/api/unlock') { if (lock && !lock.sending) release('user'); return json(res, 200, { ok: true }) }
      if (url.pathname === '/api/link') { watchClosely(); await agents(); setLink(String(v.agentId ?? ''), v.mode === 'auto' ? 'auto' : v.mode === 'explicit' ? 'explicit' : 'user'); return json(res, 200, await linkInfo()) }
      if (typeof v.text === 'string' && v.text.length > MAX_TEXT) return json(res, 200, { error: `글이 너무 길어 보내지 않았습니다(${v.text.length.toLocaleString()}자). ${MAX_TEXT.toLocaleString()}자까지 보낼 수 있으니 나눠서 보내 주세요.` })
      try {
        const order = orderOf(v)
        if (url.pathname === '/api/send') return json(res, 200, { ok: true, ...(await send(order, typeof v.to === 'string' ? v.to : '')) })
        const made = compose(board(), order, (await linkInfo()).link?.host ?? (CODEX_ON ? 'codex' : 'claude')) // 보내지 않고 글만: 연결된 대화가 없을 때 복사용
        return json(res, 200, 'error' in made ? made : { text: made.text })
      } catch (e) { return json(res, 200, { error: plain(e, '보내지 못했습니다. 잠시 뒤 다시 눌러 주세요.') }) }
    }
    if (url.pathname === '/logo.svg') {
      res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'max-age=3600' })
      return res.end(LOGO)
    }
    if (url.pathname === '/') {
      // 웹사이트가 이 화면을 안 보이게 겹쳐 놓고 답을 누르게 하지 못한다. 편집기 안의 미리보기 창(vscode)은 그대로 열린다
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': 'frame-ancestors vscode-webview: vscode-file:' })
      return res.end(PAGE)
    }
    res.writeHead(404); res.end()
  } catch (e) {
    json(res, 500, { error: plain(e, '요청을 처리하지 못했습니다.') })
  }
})

// 쓰이고 있는 포트면 다음 번호로, 스무 번 다 차 있으면 아무 빈 포트로 연다. 주소는 실제로 열린 뒤 한 번만 알린다
let tries = 20
server.on('error', e => {
  if (e.code === 'EADDRINUSE' && tries >= 0) return server.listen(tries-- > 0 ? ++port : 0, '127.0.0.1')
  console.error(String(e)); process.exit(1)
})
server.on('listening', () => {
  port = server.address().port
  const u = `http://127.0.0.1:${port}/`
  if (args['port-file']) {
    writeFileSync(`${args['port-file']}.token`, TOKEN, { mode: 0o600 })
    writeFileSync(args['port-file'], u)
  }
  console.log(`PLAYMAKER_URL ${u} dir=${DIR}`)
})
server.listen(port, '127.0.0.1')
// macOS는 사흘 동안 손대지 않은 임시 파일을 지운다. 며칠째 답을 기다리는 보드의 주소가 지워지면 다음에 켤 때 보드가 하나 더 생기므로, 떠 있는 동안 새것으로 유지한다
function keepAddress() {
  try { if (readFileSync(args.saved, 'utf8') === `http://127.0.0.1:${port}/`) for (const f of [args.saved, `${args.saved}.token`]) utimesSync(f, new Date(), new Date()) } catch { /* 다음 번에 다시 */ }
}
// 답을 기다리는 보드는 열두 배(사흘)까지 남는다. 꺼지면 답을 보낸 것을 잊어 같은 부탁에 또 답하게 된다
setInterval(() => { recheck(); if (Date.now() - lastHit > IDLE_MS * (lock?.picks.length ? 12 : 1)) process.exit(0); if (args.saved) keepAddress() }, Number(args['tick-ms'] ?? 60_000)).unref()
