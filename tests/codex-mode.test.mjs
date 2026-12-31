// Codex 시험: node --test tests/codex-mode.test.mjs
// 가짜 codex 스크립트로 `queue --thread <ID> --message <text>` 호출과 codex.sh의 다시 쓰기·바꾸기를 확인한다(실제 Codex·브라우저 없음).
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const wait = ms => new Promise(r => setTimeout(r, ms))
const SH = new URL('../web/codex.sh', import.meta.url).pathname
const PROGRESS = '# PROGRESS\n\n## 부탁\n\n- [!] Q1 · M1-T1 · 2026-12-31\n  - 부탁: 올릴까요?\n  - 답: 올려요 | 아직이요\n  - 주의: 없음\n\n## 현재 골\n시험.\n'

function place() {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'pm-codex-test-'))), goal = join(tmp, 'goal'), bin = join(tmp, 'bin'), log = join(tmp, 'codex.log')
  mkdirSync(goal); mkdirSync(bin)
  writeFileSync(join(goal, 'PLAN.md'), '# PLAN\n\n## 마일스톤 1: 시험\n- [!] M1-T1: 첫 작업\n')
  writeFileSync(join(goal, 'PROGRESS.md'), PROGRESS)
  writeFileSync(join(goal, 'goal-command.md'), '/goal 끝나면 완료다.\n')
  writeFileSync(join(bin, 'codex'), `#!/bin/sh\nfor a in "$@"; do printf '<%s>\\n' "$a"; done >> "${log}"\n`)
  chmodSync(join(bin, 'codex'), 0o755)
  const kids = []
  // codex.sh를 앞에서 띄운다: 다시 쓰면 끝나고, 새로 띄우면 그 자신이 서버로 남는다
  const run = async thread => {
    let out = '', done = false
    const c = spawn('sh', [SH, goal], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TMPDIR: tmp, CODEX_THREAD_ID: thread } })
    kids.push(c); c.stdout.on('data', d => { out += d }); c.stderr.on('data', d => { out += d }); c.on('close', () => { done = true })
    for (let i = 0; i < 100 && !/URL \S+/.test(out) && !done; i++) await wait(50)
    return { out, said: () => out, url: out.match(/URL (\S+)/)?.[1], child: c, alive: () => !done }
  }
  // 새 서버가 뜨면 주소와 토큰이 임시 이름에서 제자리로 옮겨진다
  const token = async () => { for (let i = 0; i < 60 && readdirSync(tmp).some(f => f.includes('.new.')); i++) await wait(50); return readFileSync(join(tmp, readdirSync(tmp).find(f => f.endsWith('.token'))), 'utf8') }
  return { tmp, goal, log, run, token, stop: () => { kids.forEach(c => c.kill()); rmSync(tmp, { recursive: true, force: true }) } }
}
const send = (url, token, order) => fetch(url + 'api/send', { method: 'POST', headers: { 'content-type': 'application/json', 'x-playmaker-token': token, origin: url.replace(/\/$/, '') }, body: JSON.stringify(order) }).then(r => r.json())

describe('Codex', { concurrency: 4 }, () => {
  test('답은 이 스레드로 가고, 끝난 것을 볼 수 없으므로 부탁이 풀리거나 사람이 풀 때까지 잠근다', async () => {
    const p = place()
    try {
      const a = await p.run('thread-aaaa')
      const board = async () => (await fetch(a.url + 'api/board')).json()
      let b = await board()
      assert.deepEqual([b.host, b.link.name], ['codex', 'Codex thread-a'])
      assert.deepEqual(await send(a.url, await p.token(), { kind: 'answer', picks: [{ n: 0, id: 'Q1', label: '올려요' }] }), { ok: true, to: 'Codex thread-a', unsure: false })
      const log = readFileSync(p.log, 'utf8')
      assert.ok(log.startsWith('<queue>\n<--thread>\n<thread-aaaa>\n<--message>\n<[playmaker] 부탁에 대한 답입니다.'))
      assert.ok(log.includes('create_goal을 불러'))
      b = await board()
      assert.ok(b.lock); assert.equal(b.ended, null)
      writeFileSync(join(p.goal, 'PROGRESS.md'), PROGRESS.replace('[!]', '[x]'))
      b = await board()
      assert.equal(b.lock, null); assert.equal(b.ended.how, 'settled')
    } finally { p.stop() }
  })

  test('같은 스레드면 떠 있는 보드를 다시 쓰고, 다른 스레드면 새로 띄운 뒤 옛 보드를 끈다', async () => {
    const p = place()
    try {
      const a = await p.run('thread-aaaa')
      assert.ok(a.alive(), '서버가 앞에서 돌고 있다')
      await p.token()
      const again = await p.run('thread-aaaa')
      await wait(100)
      assert.match(again.out, /reused/); assert.equal(again.url, a.url); assert.ok(!again.alive())
      const b = await p.run('thread-bbbb')
      assert.notEqual(b.url, a.url)
      assert.equal((await (await fetch(b.url + 'api/health')).json()).thread, 'thread-bbbb')
      for (let i = 0; i < 40 && a.alive(); i++) await wait(100)
      assert.ok(!a.alive(), '옛 스레드의 보드는 꺼졌다')
      await send(b.url, await p.token(), { kind: 'explain' })
      assert.ok(readFileSync(p.log, 'utf8').includes('<thread-bbbb>'))
    } finally { p.stop() }
  })

  test('답을 기다리는 보드는 다른 스레드가 불러도 바꾸지 않고 까닭을 알린다. 풀린 뒤에는 바꾼다', async () => {
    const p = place()
    try {
      const a = await p.run('thread-aaaa'), token = await p.token()
      await send(a.url, token, { kind: 'answer', picks: [{ n: 0, id: 'Q1', label: '올려요' }] })
      const b = await p.run('thread-bbbb')
      for (let i = 0; i < 40 && b.alive(); i++) await wait(50)
      assert.equal(b.url, a.url); assert.match(b.out, /reused\nNOTE 먼저 연 Codex 대화로 보낸 답을 기다리는 중/)
      assert.match((await send(b.url, token, { kind: 'answer', picks: [{ n: 0, id: 'Q1', label: '아직이요' }] })).error, /먼저 보낸 글/)
      // 하던 일이 글을 다듬은 것만으로는 풀리지 않고, 까닭이 날짜와 함께 적히면 풀린다
      const board = async () => (await fetch(a.url + 'api/board')).json()
      writeFileSync(join(p.goal, 'PROGRESS.md'), PROGRESS.replace('올릴까요?', '홈페이지에 올릴까요?'))
      assert.ok((await board()).lock)
      writeFileSync(join(p.goal, 'PROGRESS.md'), PROGRESS.replace('  - 답:', '  - 이유: 2027-01-05에 다시 묻습니다.\n  - 답:'))
      assert.equal((await board()).ended.how, 'checked')
      const c = await p.run('thread-bbbb')
      assert.notEqual(c.url, a.url)
    } finally { p.stop() }
  })

  test('켜는 사이에 먼저 연 보드에서 답을 보냈으면 그 보드를 그대로 쓰고, 열리지 않는 새 주소 대신 쓸 주소를 알린다', async () => {
    const p = place()
    try {
      const a = await p.run('thread-aaaa'), token = await p.token()
      writeFileSync(join(p.tmp, 'bin/node'), `#!/bin/sh\n[ "$1" = -e ] || sleep 1.5\nexec "${process.execPath}" "$@"\n`) // 새 서버가 늦게 뜬다
      chmodSync(join(p.tmp, 'bin/node'), 0o755)
      const up = p.run('thread-bbbb')
      await wait(700)
      assert.equal((await send(a.url, token, { kind: 'answer', picks: [{ n: 0, id: 'Q1', label: '올려요' }] })).ok, true)
      const b = await up
      for (let i = 0; i < 60 && b.alive(); i++) await wait(50)
      assert.ok(!b.alive())
      assert.ok(b.said().endsWith('이 대화가 답을 받습니다.\n') && b.said().includes(`\nURL ${a.url} reused\nNOTE 켜는 사이에`), b.said())
      assert.ok((await (await fetch(a.url + 'api/board')).json()).lock, '답을 보낸 것을 잊지 않았다')
    } finally { p.stop() }
  })

  test('새 보드가 못 뜨고 끝나도 옛 보드를 잃어버리지 않는다. 다음에 제대로 뜨면 옛 보드를 끈다', async () => {
    const p = place()
    try {
      const a = await p.run('thread-aaaa')
      await p.token()
      writeFileSync(join(p.tmp, 'bin/node'), '#!/bin/sh\n[ "$1" = -e ] && exit 0\nsleep 0.3; echo "Error: listen EPERM"; exit 1\n')
      chmodSync(join(p.tmp, 'bin/node'), 0o755)
      const bad = await p.run('thread-bbbb')
      assert.match(bad.out, /EPERM/); assert.ok(a.alive())
      rmSync(join(p.tmp, 'bin/node'))
      const b = await p.run('thread-bbbb')
      assert.notEqual(b.url, a.url)
      for (let i = 0; i < 40 && a.alive(); i++) await wait(100)
      assert.ok(!a.alive(), '옛 스레드의 보드는 꺼졌다')
    } finally { p.stop() }
  })

  test('골 폴더가 아니면 이유를 말하고 끝난다', async () => {
    const p = place()
    try { rmSync(join(p.goal, 'PLAN.md')); const r = await p.run('t'); await wait(100); assert.match(r.out, /PLAN\.md와 PROGRESS\.md가 있는 폴더가 아닙니다/); assert.ok(!r.alive()) } finally { p.stop() }
  })
})
