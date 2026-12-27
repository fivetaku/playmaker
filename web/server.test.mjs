// 웹 보기 서버 테스트: node --test plugins/playmaker/web/server.test.mjs
// 가짜 paseo CLI로 세션 목록·전송을 흉내 내고, 읽기·연결·토큰·출처 검사를 확인한다.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vm from 'node:vm'
import { LOOP_ACTIONS } from '../hooks/parse.ts'

const PLAN = `# PLAN

## 마일스톤 1: 저장과 복원
- 완료 조건: 새로고침 뒤 값이 남는다
- [x] M1-T1: 토글 변경 시 저장한다
- [>] M1-T2: 로드 시 복원한다

## 마일스톤 2: 격리
- [!] M2-T1: 사용자 키만 저장하도록 제한한다
- [ ] M2-T2: 검증을 실행한다
`
const PROGRESS = `# PROGRESS

## 현재 골
설정 토글을 유지한다.

## 현재 마일스톤
M1 진행 중.

## 완료
(없음)
`

const tmp = mkdtempSync(join(tmpdir(), 'pm-web-test-'))
const goal = join(tmp, 'goal')
const sentLog = join(tmp, 'sent.log')
const fake = join(tmp, 'paseo')
const portFile = join(tmp, 'url')
let child, url, token

before(async () => {
  await import('node:fs').then(fs => fs.mkdirSync(goal))
  writeFileSync(join(goal, 'PLAN.md'), PLAN)
  writeFileSync(join(goal, 'PROGRESS.md'), PROGRESS)
  // 가짜 paseo: ls --json 은 이 골 폴더에서 도는 세션 둘을, send 는 인자를 기록
  writeFileSync(fake, `#!/bin/sh
case "$1" in
  ls) printf '[{"id":"aaaa1111-0000","shortId":"aaaa111","name":"골 작업 세션","status":"idle","cwd":"${tmp}"},{"id":"bbbb2222-0000","shortId":"bbbb222","name":"다른 세션","status":"running","cwd":"${tmp}"},{"id":"cccc3333-0000","shortId":"cccc333","name":"남의 폴더","status":"idle","cwd":"/elsewhere"}]' ;;
  send) shift; printf '%s\\n' "$@" >> "${sentLog}"; printf '{"status":"sent"}' ;;
esac
`)
  chmodSync(fake, 0o755)
  child = spawn(process.execPath, [new URL('./server.mjs', import.meta.url).pathname, '--dir', goal, '--port', '4890', '--port-file', portFile, '--paseo', fake, '--project', tmp, '--agent', 'aaaa1111-0000'], { stdio: 'ignore' })
  for (let i = 0; i < 50 && !existsSync(portFile + '.token'); i++) await new Promise(r => setTimeout(r, 100))
  for (let i = 0; i < 50 && !(existsSync(portFile) && readFileSync(portFile, 'utf8')); i++) await new Promise(r => setTimeout(r, 100))
  url = readFileSync(portFile, 'utf8')
  token = readFileSync(portFile + '.token', 'utf8')
})

after(() => child?.kill())

const post = (path, body, headers = {}) => fetch(url + path, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-playmaker-token': token, origin: url.replace(/\/$/, ''), ...headers },
  body: JSON.stringify(body),
})

test('health: 이 골 폴더를 알려 준다', async () => {
  const h = await (await fetch(url + 'api/health')).json()
  assert.equal(h.app, 'playmaker')
  assert.equal(h.dir, goal)
})

test('board: 마커 4종을 상태로 읽고, 같은 프로젝트 세션만 목록에 올린다', async () => {
  const b = await (await fetch(url + 'api/board')).json()
  assert.deepEqual(b.milestones[0].tasks.map(t => t.state), ['done', 'doing'])
  assert.deepEqual(b.milestones[1].tasks.map(t => t.state), ['waiting', 'todo'])
  assert.equal(b.paseo, true)
  assert.equal(b.link.name, '골 작업 세션')
  assert.deepEqual(b.agents.map(a => a.name), ['골 작업 세션', '다른 세션'])
})

test('페이지: 토큰이 심겨 있고 자리표시자는 남지 않는다', async () => {
  const html = await (await fetch(url)).text()
  assert.ok(html.includes(token))
  assert.ok(!html.includes('__TOKEN__'))
})

test('쓰기 요청: 토큰이 없거나 다른 출처면 403', async () => {
  assert.equal((await post('api/send', { text: 'x' }, { 'x-playmaker-token': 'wrong' })).status, 403)
  assert.equal((await post('api/send', { text: 'x' }, { origin: 'http://evil.example' })).status, 403)
  assert.equal((await post('api/link', { agentId: 'bbbb2222-0000' }, { 'x-playmaker-token': '' })).status, 403)
})

test('전송: 연결된 세션으로 paseo send, 보낸 기록에 작업·이름이 남는다', async () => {
  const r = await (await post('api/send', { text: '[playmaker · M2-T1] 확인', task: 'M2-T1', label: '승인하고 진행' })).json()
  assert.equal(r.ok, true)
  assert.equal(r.to, '골 작업 세션')
  const argv = readFileSync(sentLog, 'utf8').trim().split('\n')
  assert.equal(argv[0], 'aaaa1111-0000')
  assert.ok(argv.includes('--no-wait'))
  assert.ok(argv.includes('[playmaker · M2-T1] 확인'))
  const b = await (await fetch(url + 'api/board')).json()
  assert.equal(b.sent[0].task, 'M2-T1')
  assert.equal(b.sent[0].label, '승인하고 진행')
})

test('연결: auto는 살아 있는 연결을 바꾸지 않고, user는 바꾼다', async () => {
  let b = await (await post('api/link', { agentId: 'bbbb2222-0000', mode: 'auto' })).json()
  assert.equal(b.link.name, '골 작업 세션')
  b = await (await post('api/link', { agentId: 'bbbb2222-0000', mode: 'user' })).json()
  assert.equal(b.link.name, '다른 세션')
})

test('빈 메시지는 400', async () => {
  assert.equal((await post('api/send', { text: '   ' })).status, 400)
})

// ── insane-loop 저널(LOOP.md) ── 요청마다 다시 읽으므로 파일을 바꿔 가며 확인한다
const LOOP = `# insane-loop 저널: 설정 토글

- status: gate_pending
- reviewer: codex (사다리2단)

## 회차 3 — 2026-10-21
- 검증: 통과 4/6 / 실패 항목: V5, V6
- 사다리 단계: 2 / 리뷰어: codex
- 판정: gate_pending: 서버 저장도 할까요?
`
const board = async () => (await fetch(url + 'api/board')).json()

test('LOOP.md 없음: 루프 필드가 없다', async () => {
  const b = await board()
  assert.equal(b.loop, undefined)
  assert.equal(b.loopInfo, undefined)
})

test('LOOP.md gate_pending(골 폴더): 회차 줄과 판단 대기 질문', async () => {
  writeFileSync(join(goal, 'LOOP.md'), LOOP)
  try {
    const b = await board()
    assert.equal(b.loop.status, 'gate_pending')
    assert.equal(b.loopInfo, '루프 회차 3 · 검증 4/6 · 사다리 2단')
    assert.equal(b.loopGate, '⏸ 판단 대기: 서버 저장도 할까요?')
    assert.deepEqual(b.milestones[0].tasks.map(t => t.state), ['done', 'doing'])
  } finally { rmSync(join(goal, 'LOOP.md')) }
})

test('LOOP.md 있음(골 폴더 위 1단계)·done: 루프 완료', async () => {
  writeFileSync(join(tmp, 'LOOP.md'), LOOP.replace('- status: gate_pending', '- status: done').replace('통과 4/6 / 실패 항목: V5, V6', '통과 6/6').replace(/- 판정: .*\n$/, '- 판정: done\n'))
  try {
    const b = await board()
    assert.equal(b.loopInfo, '루프 완료 · 회차 3 · 검증 6/6 · 사다리 2단')
    assert.equal(b.loopGate, '')
  } finally { rmSync(join(tmp, 'LOOP.md')) }
})

test('LOOP.md 깨진 형식: 보드는 그대로, 루프 표시만 빠진다', async () => {
  writeFileSync(join(goal, 'LOOP.md'), '아무 형식 없는 메모\n- 그냥 목록\n')
  try {
    const b = await board()
    assert.equal(b.error, undefined)
    assert.equal(b.loop, undefined)
    assert.equal(b.milestones.length, 2)
  } finally { rmSync(join(goal, 'LOOP.md')) }
})

test('페이지: 루프 줄 자리와 루프 카드 행동(parse.ts와 같은 문구)이 있다', async () => {
  const html = await (await fetch(url)).text()
  assert.ok(html.includes('id="loop"'))
  for (const list of Object.values(LOOP_ACTIONS)) for (const [label, body] of list) {
    assert.ok(html.includes(`'${label}'`), label)
    assert.ok(html.includes(`'${body}'`), label)
  }
})

// ── 아무도 안 볼 때의 비용 ──
test('세션 목록: 조용할 때는 자주 묻지 않고, 메시지를 보낸 뒤에는 바로 다시 묻는다', async () => {
  const lsLog = join(tmp, 'ls.log'), counting = join(tmp, 'paseo-count'), file = join(tmp, 'url2')
  writeFileSync(counting, `#!/bin/sh\n[ "$1" = ls ] && echo x >> "${lsLog}"\nexec "${fake}" "$@"\n`)
  chmodSync(counting, 0o755)
  const calls = () => (existsSync(lsLog) ? readFileSync(lsLog, 'utf8').trim().split('\n').length : 0)
  const wait = ms => new Promise(r => setTimeout(r, ms))
  const p = spawn(process.execPath, [new URL('./server.mjs', import.meta.url).pathname, '--dir', goal, '--port', '4930', '--port-file', file, '--paseo', counting, '--project', tmp, '--agent', 'aaaa1111-0000'], { stdio: 'ignore' })
  try {
    for (let i = 0; i < 50 && !(existsSync(file) && readFileSync(file, 'utf8')); i++) await wait(100)
    const u = readFileSync(file, 'utf8'), look = async () => (await fetch(u + 'api/board')).json()
    assert.equal((await look()).link.name, '골 작업 세션')
    assert.equal(calls(), 1)
    await wait(4300)
    assert.equal((await look()).link.name, '골 작업 세션')
    assert.equal(calls(), 1)
    const headers = { 'content-type': 'application/json', 'x-playmaker-token': readFileSync(file + '.token', 'utf8'), origin: u.replace(/\/$/, '') }
    assert.equal((await (await fetch(u + 'api/send', { method: 'POST', headers, body: JSON.stringify({ text: '확인' }) })).json()).ok, true)
    await look()
    assert.equal(calls(), 2)
    await wait(4300)
    await look()
    assert.equal(calls(), 3)
  } finally { p.kill() }
})

test('세션 목록: 한 번 못 읽으면 30초를 기다리지 않고 4초 뒤에 다시 묻는다', async () => {
  const mark = join(tmp, 'failed-once'), flaky = join(tmp, 'paseo-flaky'), file = join(tmp, 'url3')
  writeFileSync(flaky, `#!/bin/sh\n[ -e "${mark}" ] || { : > "${mark}"; exit 1; }\nexec "${fake}" "$@"\n`)
  chmodSync(flaky, 0o755)
  const wait = ms => new Promise(r => setTimeout(r, ms))
  const p = spawn(process.execPath, [new URL('./server.mjs', import.meta.url).pathname, '--dir', goal, '--port', '4950', '--port-file', file, '--paseo', flaky, '--project', tmp, '--agent', 'aaaa1111-0000'], { stdio: 'ignore' })
  try {
    for (let i = 0; i < 50 && !(existsSync(file) && readFileSync(file, 'utf8')); i++) await wait(100)
    const look = async () => (await fetch(readFileSync(file, 'utf8') + 'api/board')).json()
    assert.equal((await look()).link, null)
    await wait(4300)
    assert.equal((await look()).link.name, '골 작업 세션')
  } finally { p.kill() }
})

test('페이지: 보이지 않는 탭은 묻지 않고, 다시 보이면 바로 묻는다', async () => {
  const script = (await (await fetch(url)).text()).match(/<script>([\s\S]*)<\/script>/)[1]
  const node = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'length' ? 0 : k === Symbol.iterator ? [][Symbol.iterator] : node), set: () => true, apply: () => node })
  const on = {}, timers = [], asked = []
  const document = { hidden: false, cookie: '', body: node, documentElement: node, activeElement: null, getElementById: () => node, querySelectorAll: () => [], querySelector: () => node, createElement: () => node, addEventListener: (k, f) => { (on[k] ??= []).push(f) } }
  vm.runInNewContext(script, {
    document, location: { search: '', href: url }, localStorage: { getItem: () => null, setItem() {} }, console, URLSearchParams, Date, setTimeout: () => 0,
    addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }), setInterval: (f, ms) => { timers.push([ms, f]) },
    fetch: path => { asked.push(path); return Promise.reject(new Error('시험')) },
    ...Object.fromEntries(['vBoard', 'vList', 'vDone'].map(k => [k, node])),
  })
  const everyTwoSeconds = timers.find(([ms]) => ms === 2000)[1]
  assert.deepEqual(asked, ['api/board'])
  document.hidden = true
  everyTwoSeconds(); on.visibilitychange.forEach(f => f())
  assert.equal(asked.length, 1)
  document.hidden = false
  on.visibilitychange.forEach(f => f())
  assert.equal(asked.length, 2)
  everyTwoSeconds()
  assert.equal(asked.length, 3)
})
