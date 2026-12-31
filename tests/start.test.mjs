// 켜는 스크립트 시험: node --test tests/start.test.mjs
// 다시 써도 되는 서버와 새로 띄워야 하는 서버를 가리고, 옛 서버만 끄는지 확인한다.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '')
const wait = ms => new Promise(r => setTimeout(r, ms))
const health = async url => { try { return await (await fetch(url + 'api/health')).json() } catch { return null } }

function place(name = 'goal', env = {}) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'pm-start-test-'))), goal = join(tmp, name), paseo = join(tmp, 'paseo')
  mkdirSync(goal)
  writeFileSync(join(goal, 'PLAN.md'), '# PLAN\n\n## 마일스톤 1: 시험\n- [ ] M1-T1: 첫 작업\n')
  writeFileSync(join(goal, 'PROGRESS.md'), '# PROGRESS\n')
  writeFileSync(paseo, `#!/bin/sh\n[ "$1" = ls ] || exit 0\nprintf '[{"id":"a1","shortId":"a1","name":"첫 세션","provider":"claude/x","status":"idle","cwd":"${tmp}"},{"id":"a2","shortId":"a2","name":"둘째 세션","provider":"claude/x","status":"idle","cwd":"${tmp}"}]'\n`)
  chmodSync(paseo, 0o755)
  const urls = new Set(), more = { ...env }
  const from = (root, ...agent) => new Promise(ok => execFile('sh', [`${root}/web/start.sh`, goal, root, 'k', ...agent], { env: { ...process.env, TMPDIR: tmp, ...more } }, (_e, out) => {
    const m = out.match(/URL (\S+) (\w+)/); if (m) urls.add(m[1]); ok({ out, url: m?.[1], how: m?.[2] })
  }))
  const start = (...agent) => from(ROOT, ...agent)
  // 판만 다른 플러그인 사본
  const version = v => {
    const root = join(tmp, `v${v}`)
    for (const d of ['web', 'hooks', 'types', 'assets', '.claude-plugin/plugin.json']) cpSync(join(ROOT, d), join(root, d), { recursive: true })
    const file = join(root, '.claude-plugin/plugin.json')
    writeFileSync(file, readFileSync(file, 'utf8').replace(/"version": *"[^"]*"/, `"version": "${v}"`))
    return root
  }
  const token = () => readFileSync(join(tmp, 'playmaker-web-k.url.token'), 'utf8')
  const post = async (url, path, v) => (await fetch(url + path, { method: 'POST', headers: { 'x-playmaker-token': token() }, body: JSON.stringify(v) })).json()
  const stop = async () => {
    const token = existsSync(join(tmp, 'playmaker-web-k.url.token')) ? readFileSync(join(tmp, 'playmaker-web-k.url.token'), 'utf8') : ''
    for (const u of urls) await fetch(u + 'api/quit', { method: 'POST', headers: { 'x-playmaker-token': token }, body: '{}' }).catch(() => {})
    rmSync(tmp, { recursive: true, force: true })
  }
  // 0.3.2까지의 서버 흉내: health에 판이 없고, 스스로 끄는 길도 없다. 꺼질 때 적혀 있던 주소를 남긴다
  const standIn = async dir => {
    mkdirSync(join(tmp, 'old/web'), { recursive: true })
    const file = join(tmp, 'old/web/server.mjs'), saved = JSON.stringify(join(tmp, 'playmaker-web-k.url'))
    writeFileSync(file, `import { createServer } from 'node:http'\nimport { readFileSync, writeFileSync } from 'node:fs'\nconst s = createServer((q, r) => { if (q.url === '/api/health') { r.end(JSON.stringify({ ok: true, app: 'playmaker', dir: ${JSON.stringify(dir)} })) } else { r.writeHead(404); r.end() } })\ns.listen(0, '127.0.0.1', () => writeFileSync(${saved}, 'http://127.0.0.1:' + s.address().port + '/'))\nprocess.on('SIGTERM', () => { writeFileSync(${JSON.stringify(join(tmp, 'at-stop'))}, 'x'); process.exit(0) })\n`)
    const kid = spawn(process.execPath, [file, '--dir', dir], { stdio: 'ignore' })
    for (let i = 0; i < 60 && !existsSync(join(tmp, 'playmaker-web-k.url')); i++) await wait(50)
    const over = () => kid.exitCode !== null || kid.signalCode !== null
    return { kid, url: readFileSync(join(tmp, 'playmaker-web-k.url'), 'utf8'), stopped: async () => { for (let i = 0; i < 40 && !over(); i++) await wait(50); return over() } }
  }
  return { tmp, goal, paseo, start, from, version, post, stop, standIn, env: more, session: (id, mode = 'explicit') => [id, paseo, tmp, mode] }
}

describe('start.sh', { concurrency: 8 }, () => {
  test('같은 골이면 다시 쓰고, 새 Paseo 세션이 부르면 그 세션으로 연결한다', async () => {
    const p = place()
    try {
      const a = await p.start(...p.session('a1')), b = await p.start(...p.session('a2'))
      assert.deepEqual([a.how, b.how, b.url], ['started', 'reused', a.url])
      assert.equal((await (await fetch(a.url + 'api/board')).json()).link.name, '둘째 세션')
      await p.start(...p.session('a1', 'auto')) // 세션 시작만으로는 살아 있는 연결을 빼앗지 않는다
      assert.equal((await (await fetch(a.url + 'api/board')).json()).link.name, '둘째 세션')
    } finally { await p.stop() }
  })

  test('Paseo 없이 켜진 서버는 Paseo 세션이 부르면 바꾸고, 반대는 그대로 쓴다', async () => {
    const p = place()
    try {
      const plain = await p.start(), paseo = await p.start(...p.session('a1'))
      assert.deepEqual([plain.how, paseo.how], ['started', 'started'])
      assert.equal((await health(paseo.url)).host, 'paseo')
      await wait(300)
      assert.notEqual((await health(plain.url))?.dir, p.goal, '옛 서버는 꺼졌다') // 빈 포트는 함께 도는 다른 시험이 이어받을 수 있다
      const again = await p.start()
      assert.deepEqual([again.how, again.url], ['reused', paseo.url])
    } finally { await p.stop() }
  })

  test('업데이트 뒤 남은 옛 판 서버는 새 서버가 뜬 뒤에 끈다. 주소가 달라져 열린 탭이 옛 화면에 머물지 않는다', async () => {
    for (const [name, env] of [['goal', {}], ['한글 골', { LANG: '', LC_ALL: 'C' }]]) {
      const p = place(name, env), old = await p.standIn(p.goal)
      try {
        const up = p.start()
        for (let i = 0; i < 600 && !existsSync(join(p.tmp, 'at-stop')); i++) await wait(20)
        const news = readdirSync(p.tmp).filter(f => /\.url(?:\.new\.\d+)?$/.test(f)).map(f => readFileSync(join(p.tmp, f), 'utf8'))
        const a = await up
        assert.equal(a.how, 'started'); assert.notEqual(a.url, old.url)
        assert.ok(news.includes(a.url), '옛 서버를 끌 때 새 서버는 이미 떠 있다')
        assert.ok(await old.stopped(), `옛 서버가 꺼졌다: ${name}`)
      } finally { old.kid.kill(); await p.stop() }
    }
  })

  test('답을 기다리는 보드는 새 판이 와도 바꾸지 않고, 끝난 뒤에 바꾼다. 옛 판의 대화가 새 판의 보드를 되돌리지도 않는다', async () => {
    const p = place()
    writeFileSync(join(p.goal, 'PROGRESS.md'), '# PROGRESS\n\n## 부탁\n\n- [!] Q1 · M1-T1 · 2026-12-30\n  - 부탁: 쓸까요?\n  - 답: 네 | 아니요\n  - 주의: 없음\n')
    try {
      const [one, two] = [p.version('0.4.0'), p.version('0.4.1')]
      const a = await p.from(one, ...p.session('a1'))
      assert.equal((await p.post(a.url, 'api/send', { kind: 'answer', picks: [{ n: 0, id: 'Q1', label: '네' }] })).ok, true)
      const b = await p.from(two, ...p.session('a1', 'auto'))
      assert.deepEqual([b.how, b.url], ['reused', a.url])
      assert.ok((await (await fetch(a.url + 'api/board')).json()).lock, '답을 보낸 것을 잊지 않았다')
      await p.post(a.url, 'api/unlock', {})
      const c = await p.from(two, ...p.session('a1', 'auto'))
      assert.deepEqual([c.how, (await health(c.url)).v], ['started', '0.4.1'])
      const d = await p.from(one, ...p.session('a1'))
      assert.deepEqual([d.how, d.url], ['reused', c.url])
    } finally { await p.stop() }
  })

  test('새 판으로 바꿀 때: 저절로 켜진 것이면 글을 받던 대화를 이어받고, /playmaker로 켠 것이면 그 대화로 옮긴다', async () => {
    const p = place()
    try {
      const to = async url => (await (await fetch(url + 'api/board')).json()).link.name
      await p.from(p.version('0.4.0'), ...p.session('a1'))
      const b = await p.from(p.version('0.4.1'), ...p.session('a2', 'auto'))
      assert.deepEqual([b.how, await to(b.url)], ['started', '첫 세션'])
      const c = await p.from(p.version('0.4.2'), ...p.session('a2'))
      assert.deepEqual([c.how, await to(c.url)], ['started', '둘째 세션'])
    } finally { await p.stop() }
  })

  test('새 서버가 못 뜨면 옛 주소를 잃지 않고, 다음에 제대로 뜰 때 옛 서버를 끈다', async () => {
    const p = place(), old = await p.standIn(p.goal), bin = join(p.tmp, 'bin')
    try {
      mkdirSync(bin)
      writeFileSync(join(bin, 'node'), '#!/bin/sh\n[ "$1" = -e ] && exit 0\necho "앞줄"; echo "Error: 포트를 열 수 없음"; exit 1\n')
      chmodSync(join(bin, 'node'), 0o755)
      const path = process.env.PATH
      p.env.PATH = `${bin}:${path}`
      const bad = await p.start()
      assert.match(bad.out, /ERR 서버가 뜨지 않았습니다\nError: 포트를 열 수 없음/)
      p.env.PATH = path
      assert.equal((await p.start()).how, 'started')
      assert.ok(await old.stopped())
    } finally { old.kid.kill(); await p.stop() }
  })

  test('거의 함께 켜도 보드는 하나다: 잠금이 따로 도는 보드가 둘이 되지 않는다', async () => {
    const p = place()
    try {
      const all = await Promise.all([p.start(), p.start(), p.start()])
      assert.deepEqual([new Set(all.map(x => x.url)).size, all.map(x => x.how).sort()], [1, ['reused', 'reused', 'started']])
      assert.ok(!existsSync(join(p.tmp, 'playmaker-web-k.url.lock')))
    } finally { await p.stop() }
  })

  test('따옴표나 역슬래시가 든 폴더, 프록시를 쓰는 환경에서도 떠 있는 보드를 알아본다', async () => {
    for (const p of [place('my "new" app\\x'), place('goal', { http_proxy: 'http://127.0.0.1:9', all_proxy: 'http://127.0.0.1:9', no_proxy: '' })]) {
      try { assert.deepEqual([(await p.start()).how, (await p.start()).how], ['started', 'reused'], p.goal) } finally { await p.stop() }
    }
  })

  test('이 골의 playmaker가 아니면 건드리지 않고, 다른 골의 보드를 이 골의 것이라고 하지 않는다', async () => {
    const p = place(), other = await p.standIn('/다른/골')
    try {
      const a = await p.start()
      assert.equal(a.how, 'started'); assert.notEqual(a.url, other.url)
      await wait(300)
      assert.ok(await health(other.url), '남의 서버는 그대로 있다')
    } finally { other.kid.kill(); await p.stop() }
  })

  test('오래된 Node면 무엇이 필요한지 말하고 끝난다', async () => {
    const p = place(), bin = join(p.tmp, 'bin')
    try {
      mkdirSync(bin)
      writeFileSync(join(bin, 'node'), '#!/bin/sh\n[ "$1" = -v ] && { echo v20.1.0; exit 0; }\nexit 1\n')
      chmodSync(join(bin, 'node'), 0o755)
      p.env.PATH = `${bin}:${process.env.PATH}`
      assert.match((await p.start()).out, /ERR Node 22\.18 이상이 필요합니다 \(지금 v20\.1\.0\)/)
    } finally { await p.stop() }
  })
})
