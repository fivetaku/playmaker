// 켜는 스크립트 시험: node --test tests/start.test.mjs
// 다시 써도 되는 서버와 새로 띄워야 하는 서버를 가리고, 옛 서버만 끄는지 확인한다.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '')
const wait = ms => new Promise(r => setTimeout(r, ms))
const health = async url => { try { return await (await fetch(url + 'api/health')).json() } catch { return null } }

function place(name = 'goal', env = {}) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'pm-start-test-'))), goal = join(tmp, name), paseo = join(tmp, 'paseo')
  mkdirSync(goal)
  writeFileSync(join(goal, 'PLAN.md'), '# PLAN\n\n## 마일스톤 1: 시험\n- [ ] M1-T1: 첫 작업\n')
  writeFileSync(join(goal, 'PROGRESS.md'), '# PROGRESS\n')
  writeFileSync(paseo, `#!/bin/sh\n[ "$1" = ls ] || exit 0\n[ -e "${tmp}/slow" ] && sleep "$(cat "${tmp}/slow")"\nprintf '[{"id":"a1","shortId":"a1","name":"첫 세션","provider":"claude/x","status":"idle","cwd":"${tmp}"},{"id":"a2","shortId":"a2","name":"둘째 세션","provider":"claude/x","status":"idle","cwd":"${tmp}"}]'\n`)
  chmodSync(paseo, 0o755)
  const slow = ms => writeFileSync(join(tmp, 'slow'), String(ms / 1000))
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
  // 0.3.2까지의 서버 흉내: health에 판이 없고, 스스로 끄는 길도 없다. 꺼질 때 적혀 있던 주소를 남긴다. lag: 받는 대화를 묻는 데 걸리는 시간
  const standIn = async (dir, link = null, more = [], lag = 0) => {
    mkdirSync(join(tmp, 'old/web'), { recursive: true })
    const file = join(tmp, 'old/web/server.mjs'), saved = JSON.stringify(join(tmp, 'playmaker-web-k.url'))
    writeFileSync(file, `import { createServer } from 'node:http'\nimport { readFileSync, writeFileSync } from 'node:fs'\nconst s = createServer((q, r) => { if (q.url === '/api/health') { r.end(JSON.stringify({ ok: true, app: 'playmaker', dir: ${JSON.stringify(dir)} })) } else if (q.url === '/api/board') { setTimeout(() => r.end(JSON.stringify(${JSON.stringify({ paseo: !!link, link, agents: [] })})), ${lag}) } else { r.writeHead(404); r.end() } })\ns.listen(0, '127.0.0.1', () => writeFileSync(${saved}, 'http://127.0.0.1:' + s.address().port + '/'))\nprocess.on('SIGTERM', () => { writeFileSync(${JSON.stringify(join(tmp, 'at-stop'))}, 'x'); process.exit(0) })\n`)
    const kid = spawn(process.execPath, [file, '--dir', dir, '--port-file', join(tmp, 'playmaker-web-k.url'), ...more], { stdio: 'ignore' })
    for (let i = 0; i < 60 && !existsSync(join(tmp, 'playmaker-web-k.url')); i++) await wait(50)
    const over = () => kid.exitCode !== null || kid.signalCode !== null
    return { kid, url: readFileSync(join(tmp, 'playmaker-web-k.url'), 'utf8'), stopped: async () => { for (let i = 0; i < 40 && !over(); i++) await wait(50); return over() } }
  }
  return { tmp, goal, paseo, slow, start, from, version, post, stop, standIn, env: more, session: (id, mode = 'explicit') => [id, paseo, tmp, mode] }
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
        assert.equal((await health(a.url))?.dir, p.goal, '새 서버까지 끄지 않았다')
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

  test('Paseo 대화가 쓰는 옛 판의 보드를 Paseo 밖에서 켜면 새 보드도 그 대화로 보낸다. 다음 판으로 바뀔 때도 그렇다', async () => {
    const p = place('한글 골'), old = await p.standIn(p.goal, { id: 'a1', name: '첫 세션' }, ['--paseo', p.paseo, '--project', p.tmp, '--agent', 'a1'])
    try {
      const to = async url => { const b = await (await fetch(url + 'api/board')).json(); return [b.host, b.link?.name, b.agents.length] }
      const a = await p.start()
      assert.equal(a.how, 'started'); assert.ok(await old.stopped())
      assert.deepEqual(await to(a.url), ['paseo', '첫 세션', 2])
      const b = await p.from(p.version('9.0.0'))
      assert.equal(b.how, 'started'); assert.deepEqual(await to(b.url), ['paseo', '첫 세션', 2])
      const c = await p.from(p.version('9.0.1'), ...p.session('a2', 'auto'))
      assert.equal(c.how, 'started'); assert.deepEqual(await to(c.url), ['paseo', '첫 세션', 2])
    } finally { old.kid.kill(); await p.stop() }
  })

  test('옛 보드가 글을 보내던 길을 알 수 없으면, 답을 보낼 곳이 없는 보드로 바꾸지 않고 그대로 쓴다', async () => {
    const p = place(), old = await p.standIn(p.goal, { id: 'a1', name: '첫 세션' })
    try {
      const a = await p.start()
      assert.deepEqual([a.how, a.url], ['reused', old.url])
      const b = await p.start(...p.session('a2', 'auto'))
      assert.equal(b.how, 'started'); assert.ok(await old.stopped())
      assert.equal((await (await fetch(b.url + 'api/board')).json()).link.name, '첫 세션')
    } finally { old.kid.kill(); await p.stop() }
  })

  test('켜는 데 오래 걸려도 살아 있으면 기다린다. 죽은 자국은 한 곳만 넘겨받는다', async () => {
    const p = place(), lock = join(p.tmp, 'playmaker-web-k.url.lock'), alive = spawn('sleep', ['30'], { stdio: 'ignore' })
    try {
      mkdirSync(lock); writeFileSync(join(lock, 'pid'), String(alive.pid))
      let done = false
      const all = Promise.all([p.start(), p.start()]).then(x => { done = true; return x })
      await wait(7000)
      assert.ok(!done, '켜는 중인 것이 살아 있다')
      alive.kill()
      const got = await all
      assert.deepEqual([new Set(got.map(x => x.url)).size, got.map(x => x.how).sort()], [1, ['reused', 'started']])
      assert.ok(!existsSync(lock))
    } finally { alive.kill(); await p.stop() }
  })

  test('번호도 적기 전에 죽은 자국이면 함께 기다리던 것 가운데 한 곳만 넘겨받는다. 서로의 새 보드를 끄지 않는다', async () => {
    const p = place(), old = await p.standIn(p.goal, { id: 'a1', name: '첫 세션' }, ['--paseo', p.paseo, '--project', p.tmp, '--agent', 'a1'], 1500)
    try {
      mkdirSync(join(p.tmp, 'playmaker-web-k.url.lock'))
      const all = await Promise.all([1, 2, 3].map(() => p.start(...p.session('a2', 'auto'))))
      assert.deepEqual([new Set(all.map(x => x.url)).size, all.map(x => x.how).sort()], [1, ['reused', 'reused', 'started']])
      assert.equal((await health(all[0].url))?.dir, p.goal)
    } finally { old.kid.kill(); await p.stop() }
  })

  test('옛 보드를 끄고 바꾸는 사이에 끊으라고 해도 끝까지 바꾼다. 보드가 하나도 안 남거나 둘이 남지 않는다', async () => {
    const p = place(), file = join(p.tmp, 'playmaker-web-k.url'), asked = join(p.tmp, 'asked'), run = join(p.tmp, 'early.mjs')
    // 이 판보다 낮은 보드. 끄라고 하면 1초 뒤에 꺼진다
    writeFileSync(run, `import { createServer } from 'node:http'\nimport { writeFileSync } from 'node:fs'\nconst s = createServer((q, r) => { if (q.url !== '/api/quit') return r.end(JSON.stringify({ app: 'playmaker', dir: ${JSON.stringify(p.goal)}, v: '0.3.9' }))\n  writeFileSync(${JSON.stringify(asked)}, 'x'); setTimeout(() => { r.end('{"ok":true}'); setTimeout(() => process.exit(0), 50) }, 1000) })\ns.listen(0, '127.0.0.1', () => writeFileSync(${JSON.stringify(file)}, 'http://127.0.0.1:' + s.address().port + '/'))\n`)
    const old = spawn(process.execPath, [run], { stdio: 'ignore' })
    let url
    try {
      for (let i = 0; i < 60 && !existsSync(file); i++) await wait(50)
      let out = ''
      const up = spawn('sh', [`${ROOT}/web/start.sh`, p.goal, ROOT, 'k'], { env: { ...process.env, TMPDIR: p.tmp }, stdio: ['ignore', 'pipe', 'ignore'] })
      up.stdout.on('data', d => { out += d })
      const over = new Promise(ok => up.on('close', ok))
      for (let i = 0; i < 200 && !existsSync(asked); i++) await wait(20)
      up.kill('SIGTERM')
      await over
      url = out.match(/URL (\S+) started/)?.[1]
      assert.deepEqual([readFileSync(file, 'utf8'), (await health(url))?.dir], [url, p.goal])
    } finally { old.kill(); if (url) await p.post(url, 'api/quit', {}).catch(() => {}); await p.stop() }
  })

  test('켜는 사이에 옛 보드에서 답을 보냈으면 새 서버를 물리고 옛 보드를 그대로 쓴다', async () => {
    const p = place()
    writeFileSync(join(p.goal, 'PROGRESS.md'), '# PROGRESS\n\n## 부탁\n\n- [!] Q1 · M1-T1 · 2026-12-30\n  - 부탁: 쓸까요?\n  - 답: 네 | 아니요\n  - 주의: 없음\n')
    const bin = join(p.tmp, 'bin'), node = process.execPath
    try {
      const a = await p.from(p.version('0.4.0'), ...p.session('a1'))
      mkdirSync(bin); writeFileSync(join(bin, 'node'), `#!/bin/sh\n[ "$1" = -e ] || sleep 1.5\nexec "${node}" "$@"\n`); chmodSync(join(bin, 'node'), 0o755) // 새 서버가 늦게 뜬다
      p.env.PATH = `${bin}:${process.env.PATH}`
      const up = p.from(p.version('0.4.1'), ...p.session('a1'))
      await wait(900)
      assert.equal((await p.post(a.url, 'api/send', { kind: 'answer', picks: [{ n: 0, id: 'Q1', label: '네' }] })).ok, true)
      const b = await up
      assert.deepEqual([b.how, b.url], ['reused', a.url])
      assert.ok((await (await fetch(a.url + 'api/board')).json()).lock, '답을 보낸 것을 잊지 않았다')
      assert.ok(!readdirSync(p.tmp).some(f => f.includes('.new.')))
    } finally { await p.stop() }
  })

  test('남이 만든 주소 파일이나 주소가 아닌 글은 읽지 않는다. curl의 옵션이 되어 파일을 덮어쓰지 않게', async () => {
    const p = place(), mine = join(p.tmp, 'mine'), file = join(p.tmp, 'playmaker-web-k.url')
    try {
      writeFileSync(mine, '그대로'); writeFileSync(join(p.tmp, 'api'), ''); mkdirSync(join(p.tmp, 'evil'))
      for (const text of [`-K${p.tmp}/evil/`, `-o${mine} http://127.0.0.1:9/`, 'http://evil.example/', 'http://127.0.0.1:80@evil.example/']) {
        mkdirSync(join(p.tmp, 'evil/api'), { recursive: true }); writeFileSync(join(p.tmp, 'evil/api/health'), `output = "${mine}"\nurl = "file://${file}"\n`)
        writeFileSync(file, text)
        const a = await p.start()
        assert.match(a.url ?? a.out, /^http:\/\/127\.0\.0\.1:\d+\/$/, text)
        assert.equal(readFileSync(mine, 'utf8'), '그대로', text)
        await p.post(a.url, 'api/quit', {}) // 다음 바퀴에서 주소를 덮어쓰면 끌 수 없다
      }
    } finally { await p.stop() }
  })

  test('TMPDIR이 없으면 주소를 내 폴더에 두고, 다음에 그 보드를 다시 쓴다', async () => {
    const p = place('goal', { TMPDIR: '' }), was = '/tmp/playmaker-web-k.url'
    p.env.XDG_CACHE_HOME = join(p.tmp, 'cache')
    try {
      const a = await p.start(), b = await p.start(), dir = join(p.tmp, 'cache/playmaker', hostname()) // 집 폴더를 여러 컴퓨터가 함께 써도 주소가 섞이지 않는다
      assert.deepEqual([a.how, b.how, b.url], ['started', 'reused', a.url])
      assert.equal(readFileSync(join(dir, 'playmaker-web-k.url'), 'utf8'), a.url)
      assert.equal(statSync(dir).mode & 0o777, 0o700)
      // 0.3.2로 도는 대화가 이 골의 보드를 또 켜지 않게, 그 판이 보는 자리에도 적는다
      assert.deepEqual([readFileSync(was, 'utf8'), readFileSync(`${was}.token`, 'utf8'), statSync(`${was}.token`).mode & 0o777], [a.url, readFileSync(join(dir, 'playmaker-web-k.url.token'), 'utf8'), 0o600])
      assert.ok((await (await fetch(a.url + 'api/quit', { method: 'POST', headers: { 'x-playmaker-token': readFileSync(join(dir, 'playmaker-web-k.url.token'), 'utf8') }, body: '{}' })).json()).ok)
    } finally { for (const f of [was, `${was}.token`]) rmSync(f, { force: true }); await p.stop() }
  })

  test('0.3.2가 /tmp에 적어 둔 보드를 찾아 바꾸고, 아직 옛 판으로 도는 대화도 새 보드를 찾게 그 자리에 새 주소를 적는다', async () => {
    const p = place(), key = `was${process.pid}`, was = `/tmp/playmaker-web-${key}.url`, run = join(p.tmp, 'old.mjs')
    const start = () => new Promise(ok => execFile('sh', [`${ROOT}/web/start.sh`, p.goal, ROOT, key], { env: { ...process.env, TMPDIR: '', XDG_CACHE_HOME: join(p.tmp, 'cache') } }, (_e, out) => { const m = out.match(/URL (\S+) (\w+)/); ok({ url: m?.[1], how: m?.[2] }) }))
    const quit = url => fetch(url + 'api/quit', { method: 'POST', headers: { 'x-playmaker-token': readFileSync(`${was}.token`, 'utf8') }, body: '{}' })
    mkdirSync(join(p.tmp, 'web')); writeFileSync(join(p.tmp, 'web/server.mjs'), `import { createServer } from 'node:http'\nimport { writeFileSync } from 'node:fs'\nconst s = createServer((q, r) => { if (q.url !== '/api/health') r.writeHead(404); r.end(JSON.stringify({ app: 'playmaker', dir: ${JSON.stringify(p.goal)} })) })\ns.listen(0, '127.0.0.1', () => { writeFileSync('${was}.token', 'old', { mode: 0o600 }); writeFileSync('${was}', 'http://127.0.0.1:' + s.address().port + '/') })\n`)
    const old = spawn(process.execPath, [join(p.tmp, 'web/server.mjs'), '--dir', p.goal, '--port-file', was], { stdio: 'ignore' })
    try {
      for (let i = 0; i < 60 && !existsSync(was); i++) await wait(50)
      const a = await start()
      for (let i = 0; i < 40 && old.exitCode === null && old.signalCode === null; i++) await wait(50)
      assert.ok(old.exitCode !== null || old.signalCode !== null, '옛 보드는 꺼졌다')
      assert.deepEqual([a.how, readFileSync(was, 'utf8')], ['started', a.url])
      assert.equal(statSync(`${was}.token`).mode & 0o777, 0o600)
      assert.equal((await quit(a.url)).status, 200, '옛 자리에 적힌 토큰도 새것이다')
    } finally { old.kill(); for (const f of [was, `${was}.token`]) rmSync(f, { force: true }); await p.stop() }
  })

  test('켜는 사이에 /tmp의 그 이름이 다른 파일로 이어졌으면 그 파일을 덮어쓰지 않는다', async () => {
    const p = place(), key = `link${process.pid}`, was = `/tmp/playmaker-web-${key}.url`, bin = join(p.tmp, 'bin'), mine = join(p.tmp, 'mine')
    mkdirSync(bin); writeFileSync(join(bin, 'node'), `#!/bin/sh\n[ "$1" = -e ] || sleep 1.5\nexec "${process.execPath}" "$@"\n`); chmodSync(join(bin, 'node'), 0o755) // 새 서버가 늦게 뜬다
    writeFileSync(mine, '그대로')
    try {
      const up = new Promise(ok => execFile('sh', [`${ROOT}/web/start.sh`, p.goal, ROOT, key], { env: { ...process.env, TMPDIR: '', XDG_CACHE_HOME: join(p.tmp, 'cache'), PATH: `${bin}:${process.env.PATH}` } }, (_e, out) => ok(out.match(/URL (\S+) started/)?.[1])))
      await wait(900)
      for (const f of [was, `${was}.token`]) symlinkSync(mine, f)
      const url = await up
      assert.deepEqual([readFileSync(mine, 'utf8'), readFileSync(was, 'utf8')], ['그대로', url])
      await fetch(url + 'api/quit', { method: 'POST', headers: { 'x-playmaker-token': readFileSync(`${was}.token`, 'utf8') }, body: '{}' })
    } finally { for (const f of [was, `${was}.token`]) rmSync(f, { force: true }); await p.stop() }
  })

  test('0.3.2의 보드가 글을 보내던 대화가 쉬어 닫혔으면(연결이 없다고 말한다) 그 보드를 연 대화를 이어받는다', async () => {
    for (const [who, host] of [[['a2', 'auto'], 'paseo'], [null, 'paseo']]) {
      const p = place(), old = await p.standIn(p.goal, null, ['--paseo', p.paseo, '--project', p.tmp, '--agent', 'a1'])
      try {
        const a = await p.start(...(who ? p.session(...who) : [])), b = await (await fetch(a.url + 'api/board')).json()
        assert.deepEqual([a.how, b.host, b.link?.name], ['started', host, '첫 세션'])
      } finally { old.kid.kill(); await p.stop() }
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
