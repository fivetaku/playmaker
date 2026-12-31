// 웹 보드 서버 시험: node --test web/server.test.mjs
// 가짜 paseo CLI로 세션 목록과 전송을 흉내 내고, 읽기·보내기·잠금·토큰 검사를 확인한다. 시험마다 서버를 따로 띄워 함께 돈다.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { request } from 'node:http'
import { connect, createServer } from 'node:net'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vm from 'node:vm'

const PLAN = `# PLAN — 설정 토글

## 마일스톤 1: 저장과 복원
- 완료 조건: 새로고침 뒤 값이 남는다
- [x] M1-T1: 토글 변경 시 저장한다
- [x] M1-T2: 로드 시 복원한다

## 마일스톤 2: 격리
- [!] M2-T1: 지도 서비스를 연결한다
- [!] M2-T2: 문자 한 통을 보내 확인한다
- [ ] M2-T3: 검증을 실행한다
`
const PROGRESS = `# PROGRESS

## 부탁

- [!] Q1 · M2-T1 · 2026-12-30
  - 부탁: 지도를 유료로 쓸까요, 무료로 쓸까요?
  - 이유: 돈이 드는 선택입니다.
  - 답: 유료 (한 달 9달러) | 무료 (하루 1,000번까지)
  - 주의: 유료는 매달 9달러가 듭니다.
- [!] Q2 · M2-T2 · 2026-12-30
  - 부탁: 번호를 넣어 주세요.
  - 방법: \`setphone\`을 실행합니다.
  - 답: 했어요 (확인하고 이어 갑니다) | 나중에 할게요 (그대로 남습니다)
  - 주의: 없음

## 현재 골
설정 토글을 유지한다.
`
const wait = ms => new Promise(r => setTimeout(r, ms))
const later = (ms = 0) => new Date(Date.now() + ms).toISOString()
let nextPort = 4850

// 서버 하나와 그 서버의 골 폴더·가짜 paseo. 세션 상태는 agents.json을 바꿔 흉내 낸다
async function start({ paseo = true, extra = [], env = {}, progress = PROGRESS, plan = PLAN } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'pm-web-test-')), goal = join(tmp, 'goal'), file = join(tmp, 'url'), sentLog = join(tmp, 'sent.log'), agentsFile = join(tmp, 'agents.json'), fake = join(tmp, 'paseo')
  mkdirSync(goal)
  writeFileSync(join(goal, 'PLAN.md'), plan)
  writeFileSync(join(goal, 'PROGRESS.md'), progress)
  writeFileSync(join(goal, 'goal-command.md'), '/goal 모든 작업이 끝나면 완료다.\n')
  const agents = (status = 'idle', more = {}) => writeFileSync(agentsFile, JSON.stringify([
    { id: 'aaaa1111-0000', shortId: 'aaaa111', name: '골 작업 세션', provider: 'claude/opus', status, cwd: tmp, ...more },
    { id: 'bbbb2222-0000', shortId: 'bbbb222', name: '코덱스 세션', provider: 'codex/gpt', status: 'running', cwd: tmp },
    { id: 'cccc3333-0000', shortId: 'cccc333', name: '남의 폴더', provider: 'claude/opus', status: 'idle', cwd: '/elsewhere' },
    { id: 'dddd4444-0000', shortId: 'dddd444', name: '닫힌 세션', provider: 'claude/opus', status: 'closed', cwd: tmp }]))
  agents()
  // send: 물려받은 에이전트 ID와 인자를 그대로 적는다. 줄바꿈이 든 글도 한 인자로 남게 앞뒤에 표시를 둔다
  writeFileSync(fake, `#!/bin/sh
echo "$1" >> "${tmp}/calls.log"
case "$1" in
  ls) [ -e "${tmp}/slow-ls" ] && sleep 1; cat "${agentsFile}" ;;
  send) shift; [ -e "${tmp}/old" ] && case "$*" in *--behavior*) echo "error: unknown option '--behavior'" >&2; exit 1 ;; esac
    [ -e "${tmp}/broken" ] && { echo "daemon is down" >&2; exit 1; }
    { echo "AGENT=\${PASEO_AGENT_ID:-없음}"; for a in "$@"; do printf '<%s>\\n' "$a"; done; } >> "${sentLog}"
    [ -e "${tmp}/hang" ] && exec sleep 20
    printf '{"status":"sent"}' ;;
esac
`)
  chmodSync(fake, 0o755)
  const port = (nextPort += 3)
  const child = spawn(process.execPath, ['--no-warnings', new URL('./server.mjs', import.meta.url).pathname, '--dir', goal, '--port', String(port), '--port-file', file, ...(paseo ? ['--paseo', fake, '--project', tmp, '--agent', 'aaaa1111-0000'] : []), ...extra], { stdio: 'ignore', env: { ...process.env, PASEO_AGENT_ID: 'aaaa1111-0000', ...env } })
  for (let i = 0; i < 100 && !(existsSync(file) && readFileSync(file, 'utf8')); i++) await wait(50)
  const url = readFileSync(file, 'utf8'), token = readFileSync(file + '.token', 'utf8')
  return {
    tmp, goal, url, token, child, agents, file,
    calls: () => (existsSync(`${tmp}/calls.log`) ? readFileSync(`${tmp}/calls.log`, 'utf8').trim().split('\n') : []),
    log: () => (existsSync(sentLog) ? readFileSync(sentLog, 'utf8') : ''),
    board: async () => (await fetch(url + 'api/board')).json(),
    raw: async () => (await fetch(url + 'api/board')).text(),
    post: (path, body, headers = {}) => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-playmaker-token': token, origin: url.replace(/\/$/, ''), ...headers }, body: JSON.stringify(body) }),
    stop: () => { child.kill(); rmSync(tmp, { recursive: true, force: true }) },
  }
}
const withServer = (opts, fn) => async () => { const s = await start(opts); try { await fn(s) } finally { s.stop() } }
const free = { kind: 'answer', picks: [{ n: 0, id: 'Q1', label: '무료' }] }
const both = { kind: 'answer', picks: [{ n: 0, id: 'Q1', label: '무료' }, { n: 1, id: 'Q2', label: '했어요' }] }

// 페이지의 스크립트를 가짜 화면에서 돌린다. see: 한눈에 화면에 그려진 글, toast: 잠깐 뜨는 알림, run: 그 페이지 안에서 코드를 돌린다
async function open(s) {
  const script = (await (await fetch(s.url)).text()).match(/<script>([\s\S]*)<\/script>/)[1], els = {}
  const el = id => (els[id] ??= { id, innerHTML: '', textContent: '', className: '', value: '', dataset: {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => true }, setAttribute() {}, querySelector: () => null, focus() {} })
  const document = { hidden: false, cookie: '', body: el('body'), documentElement: el('html'), activeElement: el('body'), getElementById: el, querySelectorAll: () => [], querySelector: () => null, addEventListener() {} }
  const page = vm.createContext({
    document, location: { search: '', href: s.url, reload() {} }, console, URLSearchParams, Date, setTimeout, clearTimeout, setInterval() {}, matchMedia: () => ({ matches: true, addEventListener() {} }), innerWidth: 1200, innerHeight: 800, scrollTo() {}, scrollY: 0, navigator: {},
    fetch: (path, o) => fetch(new URL(path, s.url), o),
  })
  vm.runInContext(script, page)
  for (let i = 0; i < 100 && !el('glance').innerHTML; i++) await wait(30)
  return { see: () => el('glance').innerHTML, toast: () => el('toast').textContent, run: code => vm.runInContext(code, page) }
}
const look = async s => (await open(s)).see()
const codex = ['--codex', '/usr/bin/true', '--thread', 'thread-1']

describe('웹 보드', { concurrency: 8 }, () => {
  test('화면: 답한 부탁이 기록에서 통째로 사라져도 잠금을 풀 길이 보이고, 새로 생긴 부탁을 보낸 것처럼 그리지 않는다', withServer({ paseo: false, extra: codex }, async s => {
    await s.post('api/send', free)
    const answered = await look(s)
    assert.ok(answered.includes('보낸 답 1 · 확인하는 중 / 남은 부탁 1') && answered.includes('기다리지 않고 다시 고르기'))
    writeFileSync(join(s.goal, 'PROGRESS.md'), '# PROGRESS\n\n## 부탁\n\n(없음)\n')
    assert.match(await look(s), /보낸 글: <b>「무료」<\/b>.*data-free="1">기다리지 않고 다시 보내기/)
    writeFileSync(join(s.goal, 'PROGRESS.md'), PROGRESS.replace(/- \[!\] Q1[\s\S]*?(?=- \[!\] Q2)/, ''))
    const next = await look(s)
    assert.ok(next.includes('내 차례 1') && next.includes('기다리지 않고 고르기'))
    assert.ok(!next.includes('>보냈습니다<'))
  }))

  test('화면: 고를 답이 없는 부탁뿐이면 누를 수 없는 단추를 두지 않는다. 모든 답의 주의는 답 묶음에 이어 읽힌다', withServer({ progress: '# P\n\n## 부탁\n\n- [!] Q1 · M2-T1 · 2026-12-30\n  - 부탁: 주소를 적어 주세요.\n  - 주의: 없음\n' }, async s => {
    const none = await look(s)
    assert.ok(none.includes('대화에 직접 답해 주세요') && none.includes('받는 곳:') && !none.includes('답을 골라 주세요'))
    writeFileSync(join(s.goal, 'PROGRESS.md'), '# P\n\n## 부탁\n\n- [!] Q1 · M2-T1 · 2026-12-30\n  - 부탁: 올릴까요?\n  - 답: 네 | 아직\n  - 주의: 되돌릴 수 없습니다.\n')
    assert.match(await look(s), /<p class="w" id="(\w+)">주의: 되돌릴 수 없습니다\.<\/p><div class="opts" role="radiogroup" aria-labelledby="\w+" aria-describedby="\1">/)
  }))

  test('화면: 확인 상자에도 받는 곳이 나오고, 그사이 받는 곳이 바뀌면 상자를 닫고 알린다. 되돌릴 수 없는 답이 다른 대화로 가지 않게', withServer({}, async s => {
    const p = await open(s)
    p.run("pick[keyOf(B.openAsks[0])]='유료';care=true;draw()")
    assert.match(p.see(), /보내기 전에 한 번만 더[\s\S]*data-go="1"[\s\S]*받는 곳: [\s\S]*골 작업 세션/)
    await p.run('tick()')
    assert.ok(p.see().includes('data-go="1"'), '그대로면 상자도 그대로다')
    await s.post('api/link', { agentId: 'bbbb2222-0000', mode: 'explicit' })
    await p.run('tick()')
    assert.ok(!p.see().includes('data-go="1"') && p.see().includes('코덱스 세션'))
    assert.match(p.toast(), /받는 곳이 바뀌었습니다/)
  }))

  test('health: 골 폴더, 판, 받는 곳의 종류를 알려 준다', withServer({}, async s => {
    const h = await (await fetch(s.url + 'api/health')).json()
    assert.deepEqual([h.app, h.dir, h.host], ['playmaker', s.goal, 'paseo'])
    assert.equal(h.v, JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8')).version)
  }))

  test('board: 첫머리, 부탁, 단계 길, 같은 프로젝트의 열린 세션만', withServer({}, async s => {
    const b = await s.board()
    assert.equal(b.name, '설정 토글')
    assert.equal(b.far, '2단계 중 1단계가 끝났습니다.')
    assert.equal(b.you, '지금 답하실 부탁이 두 가지 있습니다.')
    assert.deepEqual(b.openAsks.map(a => [a.id, a.n, a.day, a.answers.map(x => !!x.confirm)]), [['Q1', 0, '12월 30일', [true, false]], ['Q2', 1, '12월 30일', [false, false]]])
    assert.deepEqual(b.steps.map(x => x.state), ['done', 'mine'])
    assert.equal(b.link.name, '골 작업 세션')
    assert.deepEqual(b.agents.map(a => [a.name, a.host]), [['골 작업 세션', 'claude'], ['코덱스 세션', 'codex']])
    assert.ok(!JSON.stringify(b.actions).includes('승인하고 진행'))
  }))

  test('파일이 그대로면 응답도 글자 하나 다르지 않다(2초마다 다시 그리지 않게)', withServer({}, async s => {
    await s.board()
    const a = await s.raw()
    await wait(1100)
    assert.equal(await s.raw(), a)
    writeFileSync(join(s.goal, 'PLAN.md'), PLAN.replace('- [ ] M2-T3', '- [x] M2-T3'))
    assert.notEqual(await s.raw(), a)
  }))

  test('웹사이트가 화면을 겹쳐 놓지 못하고, 0.3.2의 화면이 열려 있으면 새로 고침하라고 알린다', withServer({}, async s => {
    const policy = (await fetch(s.url)).headers.get('content-security-policy')
    assert.match(policy, /^frame-ancestors /); assert.doesNotMatch(policy, /\*|https?:|'self'/)
    assert.match((await s.board()).blockedGate, /새로 고침/) // 0.3.2의 화면이 위쪽 줄에 그리는 칸
  }))

  test('쓰기 요청: 토큰이 없거나 다른 출처면 403', withServer({}, async s => {
    for (const path of ['api/send', 'api/compose', 'api/link', 'api/unlock', 'api/quit']) {
      assert.equal((await s.post(path, free, { 'x-playmaker-token': 'wrong' })).status, 403, path)
      assert.equal((await s.post(path, free, { origin: 'http://evil.example' })).status, 403, path)
    }
    assert.equal(s.log(), '')
  }))

  test('답 보내기: 글은 서버가 만들고, 다른 에이전트가 아니라 사람의 글로 하던 일을 끊지 않게 보낸다', withServer({}, async s => {
    assert.deepEqual(await (await s.post('api/send', both)).json(), { ok: true, to: '골 작업 세션', unsure: false })
    const log = s.log()
    assert.ok(log.startsWith('AGENT=없음\n<aaaa1111-0000>\n<--no-wait>'))
    assert.ok(log.includes('<--behavior>\n<steer>'))
    assert.ok(log.includes(`골 폴더: ${s.goal}\n- 질문: Q1 지도를 유료로 쓸까요, 무료로 쓸까요?\n- 답: 무료 (하루 1,000번까지)\n- 질문: Q2 번호를 넣어 주세요.\n- 답: 했어요 (확인하고 이어 갑니다)`))
    assert.ok(log.includes('goal-command.md에 지금 적힌 `/goal` 줄을 답의 마지막 문단에'))
  }))

  test('--behavior를 모르는 옛 Paseo에는 빼고 보낸다', withServer({}, async s => {
    writeFileSync(join(s.tmp, 'old'), '')
    assert.equal((await (await s.post('api/send', free)).json()).ok, true)
    assert.ok(!s.log().includes('--behavior'))
  }))

  test('Codex 세션을 골라 보내면 골을 다시 시작하는 문장이 Codex용으로 바뀐다', withServer({}, async s => {
    const l = await (await s.post('api/link', { agentId: 'bbbb2222-0000', mode: 'user' })).json()
    assert.equal(l.link.name, '코덱스 세션')
    await s.post('api/send', free)
    assert.ok(s.log().includes('<bbbb2222-0000>'))
    assert.ok(s.log().includes('create_goal을 불러'))
  }))

  test('연결: auto는 살아 있는 연결을 바꾸지 않고, explicit과 user는 바꾼다', withServer({}, async s => {
    await s.board()
    assert.equal((await (await s.post('api/link', { agentId: 'bbbb2222-0000', mode: 'auto' })).json()).link.name, '골 작업 세션')
    assert.equal((await (await s.post('api/link', { agentId: 'bbbb2222-0000', mode: 'explicit' })).json()).link.name, '코덱스 세션')
    assert.equal((await (await s.post('api/link', { agentId: 'aaaa1111-0000', mode: 'user' })).json()).link.name, '골 작업 세션')
  }))

  test('연결: 세션 목록을 못 읽은 동안 새 대화가 저절로 자리를 빼앗지 않는다', withServer({}, async s => {
    writeFileSync(join(s.tmp, 'agents.json'), '깨진 목록')
    await s.post('api/link', { agentId: 'bbbb2222', mode: 'auto' })
    s.agents()
    await s.post('api/link', { agentId: '', mode: 'user' }) // 목록을 새로 읽게 한다
    for (let i = 0; i < 60 && !(await s.board()).link; i++) await wait(100)
    assert.equal((await s.board()).link.name, '골 작업 세션')
  }))

  test('화면에 보이던 받는 곳이 그사이 바뀌었으면 보내지 않고 알린다', withServer({}, async s => {
    const { link } = await s.board()
    await s.post('api/link', { agentId: 'bbbb2222', mode: 'user' })
    assert.match((await (await s.post('api/send', { ...free, to: link.id })).json()).error, /받는 곳이 「코덱스 세션」 대화로 바뀌어 보내지 않았습니다/)
    assert.equal(s.log(), '')
    assert.equal((await (await s.post('api/send', { ...free, to: (await s.board()).link.id })).json()).to, '코덱스 세션')
  }))

  test('보내면 잠긴다: 일하다 멈춘 것을 보기 전에는 끝났다고 하지 않고, 그동안 아무것도 보내지 않는다', withServer({}, async s => {
    await s.board()
    await s.post('api/send', free)
    let b = await s.board()
    assert.deepEqual([b.lock.to, b.lock.picks, b.lock.unsure], ['골 작업 세션', [{ id: 'Q1', label: '무료' }], false])
    assert.deepEqual([b.steps[1].state, b.summary], ['mine', '골 2단계 중 1단계 끝 · 보낸 답 1 확인하는 중 · 남은 부탁 1'])
    assert.equal(b.ended, null)
    for (const o of [both, { kind: 'explain' }, { kind: 'task', ms: '2', i: 0, act: 0 }]) assert.match((await (await s.post('api/send', o)).json()).error, /답을 기다리는 중/)
    s.agents('running'); await wait(4200)
    b = await s.board()
    assert.ok(b.lock, '일하는 동안 잠겨 있다')
    s.agents('idle'); await wait(4200)
    b = await s.board()
    assert.equal(b.lock, null)
    assert.equal(b.ended.how, 'ended')
    assert.equal(s.log().split('AGENT=').length - 1, 1)
  }))

  test('잠금: 목록을 읽는 사이에 시작하고 끝난 짧은 답도 알아본다. 보낸 직후의 쉬는 상태는 끝난 것으로 보지 않는다', withServer({}, async s => {
    await s.board()
    await s.post('api/send', { kind: 'explain' })
    s.agents('idle', { lastUserMessageAt: later(), updatedAt: later(900) })
    assert.ok((await s.board()).lock, '아직 시작 전일 수 있다')
    await wait(4200)
    await s.board()
    await wait(4200)
    const b = await s.board()
    assert.equal(b.lock, null)
    assert.equal(b.ended.how, 'ended')
  }))

  test('잠금: 보낸 부탁이 기록에서 풀리면 세션이 계속 일해도 남은 부탁에 답할 수 있다', withServer({}, async s => {
    await s.post('api/send', free)
    s.agents('running')
    assert.ok((await s.board()).lock)
    writeFileSync(join(s.goal, 'PROGRESS.md'), PROGRESS.replace('- [!] Q1', '- [x] Q1'))
    const b = await s.board()
    assert.equal(b.lock, null)
    assert.equal(b.ended.how, 'settled')
    assert.deepEqual(b.openAsks.map(a => a.id), ['Q2'])
    assert.equal((await (await s.post('api/send', { kind: 'answer', picks: [{ n: 1, id: 'Q2', label: '했어요' }] })).json()).ok, true)
  }))

  test('잠금은 사람이 풀 수 있고, 보내지 못했으면 잠그지 않는다', withServer({}, async s => {
    await s.post('api/send', free)
    await s.post('api/unlock', {})
    assert.equal((await s.board()).lock, null)
    writeFileSync(join(s.tmp, 'broken'), '')
    assert.equal((await (await s.post('api/send', free)).json()).error, '보내지 못했습니다. Paseo가 켜져 있는지 본 뒤 다시 눌러 주세요.') // 원문은 로그에만 적는다
    assert.equal((await s.board()).lock, null)
  }))

  test('두 번 눌러도 한 번만 간다', withServer({}, async s => {
    const r = await Promise.all([s.post('api/send', free), s.post('api/send', free)].map(async p => (await p).json()))
    assert.equal(r.filter(x => x.ok).length, 1)
    assert.equal(s.log().split('AGENT=').length - 1, 1)
  }))

  test('긴 글을 말없이 자르지 않는다. 한도를 넘으면 알리고 보내지 않는다', withServer({}, async s => {
    const long = '가'.repeat(9000) + '끝'
    assert.equal((await (await s.post('api/send', { kind: 'task', ms: '2', i: 0, text: long })).json()).ok, true)
    assert.ok(s.log().includes(long))
    await s.post('api/unlock', {})
    const r = await (await s.post('api/send', { kind: 'task', ms: '2', i: 0, text: '나'.repeat(20001) })).json()
    assert.match(r.error, /너무 길어 보내지 않았습니다/)
    assert.ok(!s.log().includes('나나나'))
  }))

  test('그사이 풀린 부탁, 없는 답, 빈 글, 모르는 요청은 보내지 않는다', withServer({}, async s => {
    for (const [o, re] of [[{ kind: 'answer', picks: [{ n: 0, id: 'Q9', label: '무료' }] }, /풀린 부탁/], [{ kind: 'answer', picks: [{ n: 0, id: 'Q1', label: '공짜' }] }, /답이 바뀌어/], [{ kind: 'answer', picks: [{ n: 0, id: 'Q1', label: '무료', on: '지도를 바꿀까요?' }] }, /부탁이 바뀌어/], [{ kind: 'task', ms: '2', i: 0, act: 2, label: '보류', on: '다른 작업' }, /작업이 바뀌어/], [{ kind: 'task', ms: '2', i: 0, act: 2, label: '이것부터 해' }, /작업이 바뀌어/], [{ kind: 'answer', picks: [] }, /고른 답이 없습니다/], [{ kind: 'task', ms: '2', i: 0, text: '   ' }, /비어 있습니다/], [{ kind: 'task', ms: '9', i: 0, act: 0 }, /작업이 바뀌어/], [{ kind: '이상한 것' }, /알 수 없는 요청/]]) {
      assert.match((await (await s.post('api/send', o)).json()).error, re)
    }
    assert.equal(s.log(), '')
    assert.equal((await s.board()).lock, null)
  }))

  test('화면에 보이던 답의 값이 그사이 바뀌었으면 보내지 않는다', withServer({}, async s => {
    const { n, id, on } = (await s.board()).openAsks[0]
    const paid = { kind: 'answer', picks: [{ n, id, label: '유료', on }] }
    writeFileSync(join(s.goal, 'PROGRESS.md'), PROGRESS.replace(/유료 \([^)]*\)/, '유료 (한 달 900달러)'))
    assert.match((await (await s.post('api/send', paid)).json()).error, /부탁이 바뀌어 보내지 않았습니다/)
    assert.equal(s.log(), '')
    writeFileSync(join(s.goal, 'PROGRESS.md'), PROGRESS)
    assert.equal((await (await s.post('api/send', paid)).json()).ok, true)
  }))

  test('연결된 대화가 없으면 보내지 않고 같은 글을 돌려준다', withServer({ paseo: false }, async s => {
    const b = await s.board()
    assert.deepEqual([b.host, b.link, b.agents], ['none', null, []])
    assert.match((await (await s.post('api/send', free)).json()).error, /연결된 대화가 없어/)
    const r = await (await s.post('api/compose', free)).json()
    assert.ok(r.text.includes('답: 무료 ('))
    assert.ok(r.text.includes('`/goal` 줄을 답의 마지막 문단에'))
  }))

  test('루프: 이 골의 LOOP.md만 붙이고, 깨진 형식이면 루프 표시만 빠진다', withServer({}, async s => {
    const LOOP = v => `# 저널\n\n- status: active\n- prd: PRD/01_PRD.md / validation: ${v}\n\n## 회차 3 — 2026-10-21\n- 검증: 통과 4/6\n- 사다리 단계: 2\n- 판정: 계속\n`
    assert.equal((await s.board()).loop, undefined)
    writeFileSync(join(s.tmp, 'LOOP.md'), LOOP('goal/VALIDATION.md'))
    assert.equal((await s.board()).loopInfo, '루프 회차 3 · 검증 4/6 · 사다리 2단')
    writeFileSync(join(s.tmp, 'LOOP.md'), LOOP('other/VALIDATION.md'))
    assert.equal((await s.board()).loop, undefined)
    writeFileSync(join(s.goal, 'LOOP.md'), '아무 형식 없는 메모\n- 그냥 목록\n')
    const b = await s.board()
    assert.deepEqual([b.error, b.loop, b.milestones.length], [undefined, undefined, 2])
  }))

  test('세션 목록: 조용할 때는 자주 묻지 않고, 보낸 뒤에는 바로 다시 묻는다', withServer({}, async s => {
    const ls = () => s.calls().filter(x => x === 'ls').length
    await s.board(); await wait(4300); await s.board()
    assert.equal(ls(), 1)
    await s.post('api/send', { kind: 'explain' }) // 보내기 직전에 지금 상태를 한 번 더 본다
    await s.board()
    assert.equal(ls(), 3)
    await wait(4300); await s.board()
    assert.equal(ls(), 4)
  }))

  test('세션 목록: 느릴 때 여러 화면이 함께 물어도 한 번만 묻는다. 늦게 온 옛 목록이 새 목록을 덮지 않는다', withServer({}, async s => {
    writeFileSync(join(s.tmp, 'slow-ls'), '')
    await Promise.all([s.board(), s.board(), s.board(), s.board()])
    assert.equal(s.calls().filter(x => x === 'ls').length, 1)
  }))

  test('연결된 대화는 오래 쉬어 닫혀도, 다른 폴더에 있어도 그대로 받는다. 새 세션이 저절로 자리를 빼앗지 않는다', withServer({}, async s => {
    s.agents('closed')
    assert.deepEqual([(await s.board()).link.name, (await s.board()).link.status], ['골 작업 세션', 'closed'])
    assert.equal((await (await s.post('api/link', { agentId: 'bbbb2222-0000', mode: 'auto' })).json()).link.name, '골 작업 세션')
    assert.equal((await (await s.post('api/send', free)).json()).to, '골 작업 세션')
    assert.ok(s.log().includes('<aaaa1111-0000>'))
    await s.post('api/unlock', {})
    assert.equal((await (await s.post('api/link', { agentId: 'cccc3333-0000', mode: 'explicit' })).json()).link.name, '남의 폴더')
    assert.equal((await (await s.post('api/send', free)).json()).to, '남의 폴더')
  }))

  test('시간이 다 되도록 끝나지 않은 전송: 보냈다고도 못 보냈다고도 하지 않고, 잠가 두어 두 번 가지 않게 한다', withServer({ extra: ['--send-ms', '700'] }, async s => {
    writeFileSync(join(s.tmp, 'hang'), '')
    assert.deepEqual(await (await s.post('api/send', free)).json(), { ok: true, to: '골 작업 세션', unsure: true })
    assert.equal((await s.board()).lock.unsure, true)
    assert.match((await (await s.post('api/send', free)).json()).error, /기다리는 중이라 보내지 않았습니다/)
    assert.equal(s.log().split('AGENT=').length - 1, 1)
  }))

  test('건너갔는지 모르는 답: 건네는 데 1분이 넘게 걸렸어도, 깨어나는 중이어도 풀지 않는다. 일하다 멈춘 것을 봐야 끝났다고 한다', withServer({ extra: ['--send-ms', '700', '--wait-ms', '300'] }, async s => {
    writeFileSync(join(s.tmp, 'hang'), '')
    s.agents('closed'); await s.post('api/send', free)
    for (const status of ['closed', 'initializing', 'idle']) {
      s.agents(status, { lastUserMessageAt: later(), updatedAt: later(1000) }); await wait(4300) // 목록은 4초마다 새로 묻는다
      assert.ok((await s.board()).lock?.unsure, status)
    }
    s.agents('running'); await wait(4300); await s.board()
    s.agents('idle'); await wait(4300)
    assert.equal((await s.board()).ended.how, 'ended')
  }))

  test('시간이 다 된 전송은 다시 보내지 않는다. 글에 든 말을 옛 Paseo의 오류로 보지 않는다', withServer({ extra: ['--send-ms', '700'] }, async s => {
    const order = { kind: 'task', ms: '2', i: 2, text: "error: unknown option '--behavior' 가 나옵니다" }
    writeFileSync(join(s.tmp, 'hang'), ''); await s.post('api/send', order)
    assert.equal(s.log().split('AGENT=').length - 1, 1)
  }))

  test('일하던 대화가 닫혔으면 답을 마쳤다고 하지 않는다', withServer({}, async s => {
    await s.post('api/send', free); s.agents('running'); assert.ok((await s.board()).lock)
    s.agents('closed'); await wait(4300)
    assert.equal((await s.board()).ended.how, 'closed')
  }))

  test('받는 대화를 바꿔도 먼저 답을 받은 대화가 일을 마칠 때까지 잠겨 있다. 그 대화가 다른 폴더에 있어도 그렇다', withServer({}, async s => {
    await s.post('api/link', { agentId: 'cccc3333-0000', mode: 'explicit' })
    assert.equal((await (await s.post('api/send', free)).json()).to, '남의 폴더')
    await s.post('api/link', { agentId: 'aaaa1111-0000', mode: 'user' })
    assert.ok((await s.board()).lock)
    assert.match((await (await s.post('api/send', free)).json()).error, /기다리는 중이라 보내지 않았습니다/)
  }))

  test('일하던 대화에 보낸 답: 하던 일이 부탁을 다듬은 것만으로는 풀지 않고, 날짜와 함께 까닭이 적히면 푼다', withServer({}, async s => {
    s.agents('running')
    await s.post('api/link', { agentId: '', mode: 'user' }); await s.board()
    await s.post('api/send', free)
    writeFileSync(join(s.goal, 'PROGRESS.md'), PROGRESS.replace('돈이 드는 선택입니다.', '매달 돈이 드는 선택입니다.'))
    assert.ok((await s.board()).lock, '글을 다듬은 것은 답을 다룬 것이 아니다')
    writeFileSync(join(s.goal, 'PROGRESS.md'), PROGRESS.replace('돈이 드는 선택입니다.', '돈이 드는 선택입니다. 2026-12-31에 다시 보기로 했습니다.'))
    const b = await s.board()
    assert.deepEqual([b.lock, b.ended.how], [null, 'checked'])
  }))

  test('목록을 못 읽는 동안에는 1분이 지나도 답을 풀지 않는다', withServer({ extra: ['--wait-ms', '300'] }, async s => {
    await s.post('api/send', free)
    writeFileSync(join(s.tmp, 'agents.json'), '깨진 목록')
    await wait(4300) // 4초마다 다시 묻는다
    await s.board(); await wait(100)
    assert.ok((await s.board()).lock)
  }))

  test('목록을 못 읽게 된 뒤에는 그 전 목록을 보고 짧은 답이 끝났다고 짐작하지 않는다', withServer({}, async s => {
    await s.post('api/send', free)
    s.agents('idle', { lastUserMessageAt: later(), updatedAt: later(900) })
    await wait(4200)
    assert.ok((await s.board()).lock, '보낸 지 5초가 안 돼 읽은 목록이다')
    writeFileSync(join(s.tmp, 'agents.json'), '깨진 목록')
    await wait(4200)
    await s.board(); await wait(100)
    assert.ok((await s.board()).lock)
  }))

  test('보는 화면이 없어도 풀린 답은 기다리지 않고, 답을 기다리는 보드는 쉰다고 꺼지지 않는다', withServer({ extra: ['--idle-ms', '2500', '--tick-ms', '100'] }, async s => {
    await s.post('api/send', free)
    await wait(3500)
    assert.equal(s.child.exitCode, null, '답을 기다리는 보드는 남아 있다')
    await fetch(s.url + 'api/health') // 방금 누가 물었으면 2.5초는 더 떠 있다. 아래 물음보다 먼저 꺼지지 않게
    writeFileSync(join(s.goal, 'PROGRESS.md'), PROGRESS.replace('- [!] Q1', '- [x] Q1'))
    assert.equal((await (await fetch(s.url + 'api/health')).json()).busy, false)
    for (let i = 0; i < 100 && s.child.exitCode === null; i++) await wait(100)
    assert.equal(s.child.exitCode, 0, '기다릴 것이 없으면 꺼진다')
  }))

  test('쉬고 있을 때만 끄라는 요청은 답을 기다리는 동안 거절한다', withServer({}, async s => {
    await s.post('api/send', free)
    assert.equal((await s.post('api/quit', { idle: true })).status, 409)
    assert.equal((await (await fetch(s.url + 'api/health')).json()).busy, true)
    await s.post('api/unlock', {})
    assert.equal((await s.post('api/quit', { idle: true })).status, 200)
  }))

  test('답을 기다리는 동안 health가 알리고(그동안 새 판으로 바꾸지 않게), 건네는 중에는 결과를 돌려준 뒤에 꺼진다', withServer({ extra: ['--send-ms', '900'] }, async s => {
    const busy = async () => (await (await fetch(s.url + 'api/health')).json()).busy
    assert.equal(await busy(), false)
    writeFileSync(join(s.tmp, 'hang'), '')
    const sending = s.post('api/send', free)
    for (let i = 0; i < 100 && !(await busy()); i++) await wait(20)
    assert.equal(await busy(), true)
    await s.post('api/quit', {})
    assert.equal((await (await sending).json()).ok, true)
    for (let i = 0; i < 40 && s.child.exitCode === null; i++) await wait(50)
    assert.equal(s.child.exitCode, 0)
  }))

  test('적어 둔 주소 파일을 떠 있는 동안 새것으로 유지한다. 다른 보드의 주소면 두고 본다', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'pm-saved-')), saved = join(tmp, 'saved.url'), old = new Date(Date.now() - 5 * 86400_000)
    const s = await start({ extra: ['--saved', saved, '--tick-ms', '100'] })
    const put = text => { for (const f of [saved, `${saved}.token`]) { writeFileSync(f, text); utimesSync(f, old, old) } }
    const fresh = () => [saved, `${saved}.token`].map(f => Date.now() - statSync(f).mtimeMs < 60_000)
    try {
      put('http://127.0.0.1:1/'); await wait(400); assert.deepEqual(fresh(), [false, false])
      put(s.url); await wait(400); assert.deepEqual(fresh(), [true, true])
    } finally { s.stop(); rmSync(tmp, { recursive: true, force: true }) }
  })

  test('잠금: 1분이 지나도 일하는 중인 답은 풀지 않는다. 끝난 것을 못 봤으면 풀되 끝났다고 하지 않는다', withServer({ extra: ['--wait-ms', '300'] }, async s => {
    s.agents('running'); await s.post('api/send', free); await wait(500)
    assert.ok((await s.board()).lock, '답을 보낸 대화가 일하는 중이다')
    await s.post('api/unlock', {})
    await s.post('api/send', { kind: 'explain' }); await wait(500) // 일하던 대화에 끼워 넣은 질문은 언제 끝났는지 알 수 없다
    let b = await s.board()
    assert.deepEqual([b.lock, b.ended.how], [null, 'unknown'])
    s.agents('idle'); await s.post('api/send', free); await wait(500)
    b = await s.board()
    assert.deepEqual([b.lock, b.ended.how], [null, 'unknown'])
  }))

  test('잠금: Codex에는 끝난 것을 볼 길이 없다. 답은 풀릴 때까지 잠그고, 물은 글은 1분 뒤 푼다', withServer({ paseo: false, extra: ['--codex', '/usr/bin/true', '--thread', 'thread-1', '--wait-ms', '300'] }, async s => {
    await s.post('api/send', free); await wait(500)
    assert.ok((await s.board()).lock)
    await s.post('api/unlock', {})
    await s.post('api/send', { kind: 'explain' }); await wait(500)
    assert.equal((await (await fetch(s.url + 'api/health')).json()).busy, false) // 보는 화면이 없어도 풀린다. 그래야 다른 대화가 새 보드를 켠다
    const b = await s.board()
    assert.deepEqual([b.lock, b.ended.how], [null, 'unknown'])
  }))

  test('잠금: 기록이 잠시 비거나 부탁이 안 보여도 풀렸다고 하지 않는다', withServer({}, async s => {
    await s.post('api/send', free)
    s.agents('running')
    for (const text of ['', PROGRESS.replace(/## 부탁[\s\S]*?## 현재 골/, '## 현재 골')]) {
      writeFileSync(join(s.goal, 'PROGRESS.md'), text)
      assert.ok((await s.board()).lock)
    }
    writeFileSync(join(s.goal, 'PROGRESS.md'), PROGRESS)
    assert.ok((await s.board()).lock)
  }))

  test('잠금: 미룬 답과 "아직 필요한지"도 받은 쪽이 기록에 적으면 풀려 남은 부탁에 답할 수 있다', withServer({}, async s => {
    s.agents('running')
    await s.post('api/send', { kind: 'answer', picks: [{ n: 1, id: 'Q2', label: '나중에 할게요' }] })
    assert.ok((await s.board()).lock)
    writeFileSync(join(s.goal, 'PROGRESS.md'), PROGRESS.replace('  - 방법:', '  - 이유: 2026-12-31에 나중에 하기로 했습니다.\n  - 방법:'))
    let b = await s.board()
    assert.deepEqual([b.lock, b.ended.how, b.openAsks.length], [null, 'checked', 2])
    await s.post('api/send', { kind: 'still', n: 1, id: 'Q2' })
    assert.ok((await s.board()).lock)
    writeFileSync(join(s.goal, 'PROGRESS.md'), PROGRESS.replace('- [!] Q2', '- [x] Q2'))
    b = await s.board()
    assert.deepEqual([b.lock, b.ended.how], [null, 'settled'])
    assert.equal((await (await s.post('api/send', free)).json()).ok, true)
  }))

  test('조각 사이에 걸친 한글도 그대로 간다', withServer({}, async s => {
    const body = Buffer.from(JSON.stringify({ kind: 'task', ms: '2', i: 0, text: '가나다' })), cut = body.indexOf(Buffer.from('나')) + 1
    const { port } = new URL(s.url)
    const answer = await new Promise(ok => {
      const c = connect(Number(port), '127.0.0.1', async () => {
        c.write(`POST /api/compose HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nx-playmaker-token: ${s.token}\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n`)
        c.write(body.subarray(0, cut)); await wait(80); c.write(body.subarray(cut))
      })
      let out = ''
      c.setEncoding('utf8'); c.on('data', x => { out += x }); c.on('end', () => ok(out))
    })
    assert.ok(answer.includes('가나다'))
  }))

  test('주소: localhost로 열어도 보낼 수 있고, 다른 이름으로 온 요청에는 기록도 토큰도 주지 않으며, 이상한 주소에도 꺼지지 않는다', withServer({}, async s => {
    const { port } = new URL(s.url)
    const get = (path, host) => new Promise((ok, fail) => request({ port, host: '127.0.0.1', path, headers: { host } }, res => { let t = ''; res.on('data', x => { t += x }); res.on('end', () => ok({ code: res.statusCode, to: res.headers.location, text: t })) }).on('error', fail).end())
    assert.equal((await get('/', `localhost:${port}`)).code, 200)
    assert.equal((await (await fetch(`http://localhost:${port}/api/compose`, { method: 'POST', headers: { 'x-playmaker-token': s.token, origin: `http://localhost:${port}` }, body: JSON.stringify(free) })).json()).text.includes('답: 무료'), true)
    for (const path of ['/', '/api/board']) assert.deepEqual(await get(path, 'evil.example'), { code: 302, to: s.url, text: '' })
    assert.equal((await get('//', `127.0.0.1:${port}`)).code, 500)
    assert.equal((await s.board()).name, '설정 토글')
  }))

  test('골 폴더를 옮겼으면 영어 오류가 아니라 무엇을 하면 되는지 알린다', withServer({}, async s => {
    rmSync(join(s.goal, 'PLAN.md'))
    assert.match((await s.board()).error, /PLAN\.md나 PROGRESS\.md를 찾지 못했습니다.*\/playmaker web/)
    assert.match((await (await s.post('api/send', free)).json()).error, /찾지 못했습니다/)
  }))

  test('세션 목록: 한 번 못 읽으면 30초를 기다리지 않고 4초 뒤에 다시 묻는다', withServer({}, async s => {
    writeFileSync(join(s.tmp, 'agents.json'), '아직 준비 안 됨')
    assert.equal((await s.board()).link, null)
    s.agents(); await wait(4300)
    assert.equal((await s.board()).link.name, '골 작업 세션')
  }))

  test('포트가 스무 개 넘게 차 있어도 켜진다', async () => {
    const from = 5600, busy = await Promise.all(Array.from({ length: 21 }, (_, i) => new Promise(ok => { const c = createServer().on('error', () => ok(null)).listen(from + i, '127.0.0.1', () => ok(c)) })))
    try {
      await withServer({ extra: ['--port', String(from)] }, async s => {
        const { port } = new URL(s.url)
        assert.ok(Number(port) < from || Number(port) > from + 20)
        assert.equal((await (await s.post('api/send', free)).json()).ok, true)
      })()
    } finally { busy.forEach(c => c?.close()) }
  })

  test('quit: 스스로 꺼진다(새 판으로 바꿀 때)', withServer({}, async s => {
    await s.post('api/quit', {})
    for (let i = 0; i < 40 && s.child.exitCode === null; i++) await wait(50)
    assert.equal(s.child.exitCode, 0)
  }))

  test('페이지: 토큰과 서버 표시가 심겨 있고, 보이지 않는 탭은 묻지 않으며, 다시 보이면 바로 묻는다', withServer({}, async s => {
    const html = await (await fetch(s.url)).text()
    assert.ok(html.includes(s.token) && !html.includes('__TOKEN__') && !html.includes('__BOOT__'))
    const script = html.match(/<script>([\s\S]*)<\/script>/)[1]
    const node = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'length' ? 0 : k === Symbol.iterator ? [][Symbol.iterator] : node), set: () => true, apply: () => node })
    const on = {}, timers = [], asked = []
    const document = { hidden: false, cookie: '', body: node, documentElement: node, activeElement: null, getElementById: () => node, querySelectorAll: () => [], querySelector: () => node, createElement: () => node, addEventListener: (k, f) => { (on[k] ??= []).push(f) } }
    vm.runInNewContext(script, {
      document, location: { search: '', href: s.url, reload() {} }, console, URLSearchParams, Date, setTimeout: () => 0, clearTimeout() {}, matchMedia: () => ({ matches: true, addEventListener() {} }), innerWidth: 1200, innerHeight: 800, scrollTo() {}, scrollY: 0, navigator: {},
      setInterval: (f, ms) => { timers.push([ms, f]) }, fetch: path => { asked.push(path); return Promise.reject(new Error('시험')) },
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
  }))
})
