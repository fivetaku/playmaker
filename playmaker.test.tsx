import { test, expect, describe, mock } from 'claude-code/testing'
import { compose, readBoard } from './hooks/parse'
import { AC_JSON, BLOCKED_PROGRESS, GOAL_COMMAND, LOOP, LOOP_BROKEN, LOOP_DONE, LOOP_GATE, PLAN_ASK, PLAN_LEGACY, PLAN_NEW, PROGRESS_ASK, PROGRESS_LEGACY, PROGRESS_NEW } from './tests/fixtures'

// ── engine mocks ────────────────────────────────────────────
// clock: false면 시계를 흉내 내지 않는다(mock.clock을 쓰는 시험). 켜면 볼 때마다 0.5초씩 흐른다(이어진 누름이 두 번 누르기로 버려지지 않게)
// mac: 시작 폴더. 주면 맥처럼 한글 이름을 모아쓴 꼴과 풀어쓴 꼴 어느 쪽으로 불러도 연다. 없으면 리눅스처럼 적힌 글자 그대로여야 연다
function mockEngine(on: any, files: Record<string, string>, mtime: number | ((path: string) => number) = 100, clock = true, mac = '') {
  const opened: string[] = [], same = (x: string) => (mac ? x.normalize('NFC') : x), real = (path: string) => Object.keys(files).find(f => same(f) === same(path)) ?? path
  let now = 0
  on('session.cwd', () => ({ value: mac || '/w' }))
  on('fs.exists', ($: any, e: any) => ({ value: real(e.path) in files }))
  on('fs.read', ($: any, e: any) => ({ value: files[real(e.path)] }))
  on('fs.stat', ($: any, e: any) => ({ value: { kind: 'file', size: (files[e.path] ?? '').length, mtimeMs: typeof mtime === 'number' ? mtime : mtime(e.path), isLink: false } }))
  on('fs.list', ($: any, e: any) => ({ value: [...new Set(Object.keys(files).filter(f => same(f).startsWith(`${same(e.path)}/`)).map(f => f.split('/').slice(e.path.split('/').length)).filter(x => x.length > 1).map(x => x[0]!))].concat(e.path === '/w' ? ['node_modules'] : []).map(name => ({ name, kind: 'dir', size: 0 })) }))
  if (clock) on('clock.now', () => ({ value: (now += 500) }))
  on('ui.open', ($: any, e: any) => { opened.push(e.id); return { value: { isPlaced: true } } })
  return opened
}

const NEW = { '/w/goal/PLAN.md': PLAN_NEW, '/w/goal/PROGRESS.md': PROGRESS_NEW }
const LEGACY = { '/w/goal/PLAN.md': PLAN_LEGACY, '/w/goal/PROGRESS.md': PROGRESS_LEGACY }
const RUN = { command: 'playmaker', args: '', origin: { kind: 'user' }, presentation: 'transcript' } as any
const pane = (surface: any, cols: number) => ({
  plugin: 'playmaker', surface, component: 'Pane', requestId: 'playmaker',
  props: { title: '골 진행', isFocused: false, bodyColumns: cols, placement: 'dock' } as any,
})

test('명령: 자동 탐색 + 작업 단위 요약', async ($, on) => {
  const opened = mockEngine(on, NEW)
  const r: any = await $.command.run(RUN)
  const text = JSON.stringify(r)
  expect(text).toContain('**3단계 중 1단계가 끝났습니다. 확인이 필요한 기록이 있습니다.**')
  expect(text).toContain('▶️ M2-T1: OAuth 콜백을 연결한다')
  expect(text).toContain('⏸️ M2-T2')
  expect(text).toContain('✅ 1. 스캐폴딩')
  expect(opened).toEqual(['playmaker'])
})

test('명령 web: 웹 보드 서버를 켜고 주소를 돌려줌 (pane은 안 엶)', async ($, on) => {
  const opened = mockEngine(on, NEW)
  const runs: any[] = []
  on('process.run', ($: any, e: any) => { runs.push(e.argv); return { value: { exitCode: 0, stdout: 'URL http://127.0.0.1:4778/ started\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } })
  const text = JSON.stringify(await $.command.run({ ...RUN, args: 'web goal' }))
  expect(runs.length).toBe(1)
  expect(runs[0][0]).toBe('sh')
  expect(String(runs[0][1]).endsWith('/web/start.sh')).toBe(true)
  expect(runs[0][2]).toBe('/w/goal')
  expect(text).toContain('http://127.0.0.1:4778/')
  expect(opened).toEqual([])
})

test('Paseo 감지: /playmaker는 한 줄 요약 + 탭 열기 (표는 웹 탭이 대신)', async ($, on) => {
  mockEngine(on, NEW)
  const calls: string[] = []
  on('env.get', ($: any, e: any) => ({ value: e.name === 'PASEO_AGENT_ID' ? 'agent-1' : undefined }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'URL http://127.0.0.1:4778/ started\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('mcp.call', ($: any, e: any) => {
    calls.push(`${e.server}/${e.tool}`)
    const text = e.tool === 'browser_list_tabs' ? JSON.stringify({ ok: true, result: { tabs: [] } }) : '{"ok":true}'
    return { value: { content: [{ type: 'text', text }], isError: false } }
  })
  const text = JSON.stringify(await $.command.run(RUN))
  expect(text).toContain('**3단계 중 1단계가 끝났습니다. 확인이 필요한 기록이 있습니다.**')
  expect(text).toContain('확인할 기록: 운영자 승인 계정을 기다린다')
  expect(text).toContain('playmaker 탭에 있습니다 (새로 열었음)')
  expect(text).not.toContain('어디까지 왔나')
  expect(calls).toEqual(['paseo/browser_list_tabs', 'paseo/browser_new_tab'])
})

test('Paseo 감지: 같은 주소 탭이 있으면 새로 열지 않음', async ($, on) => {
  mockEngine(on, NEW)
  const calls: string[] = []
  on('env.get', () => ({ value: 'agent-1' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'URL http://127.0.0.1:4778/ reused\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('mcp.call', ($: any, e: any) => {
    calls.push(e.tool)
    return { value: { content: [{ type: 'text', text: JSON.stringify({ result: { tabs: [{ browserId: 'b1', url: 'http://127.0.0.1:4778/', title: 'playmaker' }] } }) }], isError: false } }
  })
  const text = JSON.stringify(await $.command.run({ ...RUN, args: 'web' }))
  expect(text).toContain('이미 열려 있습니다')
  expect(calls).toEqual(['browser_list_tabs'])
})

for (const c of [
  { name: '이 골의 옛 보드가 있던 탭', at: 'http://127.0.0.1:4777/', title: '주차 · playmaker', dir: '/w/goal', calls: ['browser_list_tabs', 'browser_navigate'] },
  { name: '꺼진 보드의 탭', at: 'http://127.0.0.1:4777/', title: '주차 · playmaker', dir: '', calls: ['browser_list_tabs', 'browser_navigate'] },
  { name: '다른 골의 보드가 떠 있는 탭은 빼앗지 않고', at: 'http://127.0.0.1:4777/', title: '쇼핑몰 · playmaker', dir: '/w/shop', calls: ['browser_list_tabs', 'browser_new_tab'] },
  { name: '주소가 같아도 0.3.2의 화면이 남은 탭', at: 'http://127.0.0.1:4778/', title: '주차 안내 — playmaker', dir: '/w/goal', calls: ['browser_list_tabs', 'browser_navigate'] },
]) test(`Paseo 탭: ${c.name} → ${c.calls[1]}`, async ($, on) => {
  mockEngine(on, NEW)
  const calls: string[] = []
  on('env.get', () => ({ value: 'agent-1' }))
  on('process.run', ($: any, e: any) => ({ value: { exitCode: 0, stdout: e.argv[0] !== 'curl' ? 'URL http://127.0.0.1:4778/ started\n' : c.dir && e.argv.at(-1) === `${c.at}api/health` ? JSON.stringify({ app: 'playmaker', dir: c.dir }) : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('mcp.call', ($: any, e: any) => {
    calls.push(e.tool)
    return { value: { content: [{ type: 'text', text: JSON.stringify({ result: { tabs: [{ browserId: 'x', url: 'https://example.com/', title: 'playmaker' }, { browserId: 'b1', url: c.at, title: c.title }] } }) }], isError: false } }
  })
  await $.command.run({ ...RUN, args: 'web' })
  expect(calls).toEqual(c.calls)
})

for (const c of [
  { name: '이 컴퓨터의 창을 고른다', uname: 'Mac-Studio.local', opens: true },
  { name: '이 컴퓨터의 창이 없으면 열었다고 하지 않는다', uname: 'other-box', opens: false },
]) test(`Paseo 앱이 여러 컴퓨터에 열려 있으면 ${c.name}`, async ($, on) => {
  mockEngine(on, NEW)
  const made: any[] = []
  on('env.get', () => ({ value: 'agent-1' }))
  on('process.run', ($: any, e: any) => ({ value: { exitCode: 0, stdout: e.argv[0] === 'uname' ? `${c.uname}\n` : 'URL http://127.0.0.1:4778/ started\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('mcp.call', ($: any, e: any) => {
    const args = e.args
    if (e.tool === 'browser_new_tab') made.push(args.browserHostId)
    const said = e.tool === 'browser_list_tabs' ? { ok: true, result: { tabs: [] } } : args.browserHostId ? { ok: true }
      : { ok: false, error: { code: 'browser_host_ambiguous', browserHosts: [{ browserHostId: 'air', label: 'MacBookAir · Window 4 (D8)', canOpenTabs: true }, { browserHostId: 'studio', label: 'Mac-Studio · Window 1 (38)', canOpenTabs: true }] } }
    return { value: { content: [{ type: 'text', text: JSON.stringify(said) }], isError: false } }
  })
  const text = JSON.stringify(await $.command.run(RUN))
  expect(made).toEqual(c.opens ? [undefined, 'studio'] : [undefined])
  expect(text.includes('보드는 Mac-Studio 컴퓨터에 열린 Paseo의 playmaker 탭에 있습니다 (새로 열었음)')).toBe(c.opens)
  expect(text.includes('탭에 있습니다')).toBe(c.opens)
  expect(text).toContain('http://127.0.0.1:4778/')
})

test('다른 에이전트가 Paseo로 보낸 명령의 꼬리표를 폴더 경로로 읽지 않는다', async ($, on) => {
  mockEngine(on, NEW)
  const args = '<paseo-message kind="agent-message" message-id="m1" source-agent-title="다른 대화" length="10"/>'
  expect(JSON.stringify(await $.command.run({ ...RUN, args }))).toContain('3단계 중 1단계가 끝났습니다')
  expect(JSON.stringify(await $.command.run({ ...RUN, args: `goal ${args}` }))).toContain('3단계 중 1단계가 끝났습니다')
})

test('명령 web: 서버 실패 시 원인 출력', async ($, on) => {
  mockEngine(on, NEW)
  on('process.run', () => ({ value: { exitCode: 1, stdout: 'ERR node를 찾지 못했습니다\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  const text = JSON.stringify(await $.command.run({ ...RUN, args: 'web' }))
  expect(text).toContain('웹 보기를 켜지 못했습니다')
  expect(text).toContain('node를 찾지 못했습니다')
})

test('명령: commands/playmaker.md로 들어온 이름(playmaker:playmaker)도 보드를 연다', async ($, on) => {
  const opened = mockEngine(on, NEW)
  const text = JSON.stringify(await $.command.run({ ...RUN, command: 'playmaker:playmaker' }))
  expect(text).toContain('3단계 중 1단계가 끝났습니다')
  expect(opened).toEqual(['playmaker'])
})

test('명령: 골 폴더 없음', async ($, on) => {
  mockEngine(on, {})
  expect(JSON.stringify(await $.command.run(RUN))).toContain('골 폴더를 찾지 못했습니다')
})
test('band: 골이 없으면 엔진 기본만', async ($, on) => {
  on('ui.render', { component: 'AbovePrompt' }, ($: any, e: any) => { const { Text } = $.ui.resolve(e); return <Text>engine-base</Text> })
  const ui: any = await $.ui.mount({ plugin: 'playmaker', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 3, bodyColumns: 80 } as any })
  expect(await ui.find({ type: 'Text', text: /골 \d단계/ })).toBeUndefined()
})

const START = { cwd: '/w', surface: 'terminal', isInteractive: true } as any
const DONE_PLAN = PLAN_NEW.replace(/\[[ >!]\]/g, '[x]')
for (const c of [
  { name: '진행 중인 골', plan: PLAN_NEW, mtime: 100, opens: true },
  { name: '끝난 골', plan: DONE_PLAN, mtime: 100, opens: false },
  { name: '8일 묵은 골', plan: PLAN_NEW, mtime: -8 * 24 * 3600 * 1000, opens: false },
]) {
  test(`세션 시작 자동 열림: ${c.name} → ${c.opens ? '열림' : '안 열림'}`, async ($, on) => {
    const opened = mockEngine(on, { '/w/goal/PLAN.md': c.plan, '/w/goal/PROGRESS.md': PROGRESS_NEW }, c.mtime)
    on('command.register', () => ({ value: undefined }))
    on('clock.every', () => ({ value: { cancel() {} } }))
    on('session.start', ($: any, e: any) => e)
    on('ui.render', { component: 'AbovePrompt' }, ($: any, e: any) => { const { Text } = $.ui.resolve(e); return <Text>engine-base</Text> })
    await $.session.start(START)
    expect(opened.length).toBe(c.opens ? 1 : 0)
    const ui: any = await $.ui.mount({ plugin: 'playmaker', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 3, bodyColumns: 80 } as any })
    const band = await ui.find({ type: 'Text', text: /골 \d단계/ })
    if (c.opens) expect(band).toBeDefined(); else expect(band).toBeUndefined()
  })
}

for (const c of [
  { name: '골 본문', args: 'PLAN.md를 끝낼 때까지 멈추지 않는다', files: NEW, opens: true },
  { name: '/goal clear', args: 'clear', files: NEW, opens: false },
  { name: '골 폴더 없음', args: '무언가를 끝낸다', files: {}, opens: false },
]) {
  test(`/goal 실행 자동 열림: ${c.name} → ${c.opens ? '열림' : '안 열림'}`, async ($, on) => {
    const opened = mockEngine(on, c.files)
    on('command.run', { command: 'goal' }, () => ({ text: 'goal-core' }))
    const text = JSON.stringify(await $.command.run({ ...RUN, command: 'goal', args: c.args }))
    expect(text).toContain('goal-core')
    expect(opened.length).toBe(c.opens ? 1 : 0)
  })
}

const ASK = { '/w/goal/PLAN.md': PLAN_ASK, '/w/goal/PROGRESS.md': PROGRESS_ASK, '/w/goal/goal-command.md': GOAL_COMMAND }
const BAND = { plugin: 'playmaker', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: true, maxRows: 3, bodyColumns: 80 } as any } as const
const base = (on: any) => on('ui.render', { component: 'AbovePrompt' }, ($: any, e: any) => { const { Text } = $.ui.resolve(e); return <Text>engine-base</Text> })
const catchPrompts = (on: any) => {
  const sent: any[] = []
  on('prompt.submit', ($: any, e: any) => { sent.push(e); return { text: e.text } })
  return sent
}
const turn = async ($: any, turnId: string, text: string, agentId?: string) => {
  await $.turn.start({ text, turnId, ...(agentId ? { agentId } : {}) })
  return () => $.turn.complete({ turnId, answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer', ...(agentId ? { agentId } : {}) } as any)
}
const seen = async (ui: any) => JSON.stringify(await ui.drawn())

for (const surface of ['terminal', 'desktop'] as const) {
  describe(`${surface} 한눈에`, () => {
    test('늘 한눈에로 열고, 첫머리 → 내 차례 → 어디까지 왔나 순서로 보인다', async ($, on) => {
      mockEngine(on, ASK)
      await $.command.run(RUN)
      const ui: any = await $.ui.mount(pane(surface, 80))
      const t = await seen(ui)
      const order = ['주차 안내 앱', '2단계 중 1단계가 끝났습니다.', '지금 답하실 부탁이 두 가지 있습니다.', '내 차례 2', '지도를 유료와 무료 중', '유료는 매달 9달러가 듭니다.', '시험 문자를 받을 번호를', '어디까지 왔나', '기본 틀 만들기', '내 답을 기다림', '다 되면'].map(x => t.indexOf(x))
      expect(order.every(i => i >= 0)).toBe(true)
      expect([...order].sort((a, b) => a - b)).toEqual(order)
      expect(await ui.find({ type: 'Text', text: /12월 30일에 물었습니다/ })).toBeDefined()
      expect(await ui.find({ type: 'Button', key: 'send' })).toBeUndefined() // 고르기 전에는 보낼 것이 없다
    })

    test('넓으면 단계 길을 옆에, 좁으면 아래에 둔다', async ($, on) => {
      mockEngine(on, ASK)
      await $.command.run(RUN)
      const wide: any = await $.ui.mount(pane(surface, 120))
      expect(await seen(wide)).toContain('"58%"')
      await wide.unmount()
      expect(await seen(await $.ui.mount(pane(surface, 60)))).not.toContain('"58%"')
    })

    test('답 고르기: 하나만 골라도 되고 남는 개수를 말한다. 다시 누르면 풀린다', async ($, on) => {
      mockEngine(on, ASK)
      const sent = catchPrompts(on)
      await $.command.run(RUN)
      const ui: any = await $.ui.mount(pane(surface, 80))
      await ui.press({ key: 'p:0:1' })
      expect(await seen(ui)).toContain('고른 답 1개 보내기')
      expect(await seen(ui)).toContain('1개는 답하지 않은 채로 남습니다.')
      await ui.press({ key: 'p:0:1' })
      expect(await ui.find({ type: 'Button', key: 'send' })).toBeUndefined()
      await ui.press({ key: 'p:0:1' })
      await ui.press({ key: 'send' })
      expect(sent.length).toBe(1) // 주의가 없는 답은 바로 간다
      expect(sent[0].text).toContain('질문: Q1 지도를 유료와')
      expect(sent[0].text).toContain('답: 무료')
      expect(sent[0].text).not.toContain('Q2')
    })

    test('주의가 있는 답은 보내기 전에 모든 답을 보여 주며 한 번 더 확인한다', async ($, on) => {
      mockEngine(on, ASK)
      const sent = catchPrompts(on)
      await $.command.run(RUN)
      const ui: any = await $.ui.mount(pane(surface, 80))
      await ui.press({ key: 'p:0:0' })
      await ui.press({ key: 'p:1:0' })
      await ui.press({ key: 'send' })
      expect(sent.length).toBe(0)
      const t = await seen(ui)
      expect(t).toContain('보내기 전에 한 번만 더 봐 주세요')
      expect(t.slice(t.indexOf('보내기 전에'))).toContain('했어요')
      await ui.press({ key: 'back' })
      expect(await ui.find({ type: 'Button', key: 'go' })).toBeUndefined()
      await ui.press({ key: 'send' })
      await ui.press({ key: 'go' })
      expect(sent.length).toBe(1)
      expect(sent[0].text).toContain('- 답: 유료 (한 달 9달러, 하루 10만 번까지)\n- 질문: Q2')
    })
  })

  describe(`${surface} 작업판`, () => {
    const board = async ($: any, on: any, files: Record<string, string>, cols = 90) => {
      mockEngine(on, files)
      await $.command.run(RUN)
      const ui: any = await $.ui.mount(pane(surface, cols))
      await ui.press({ key: 'work' })
      return ui
    }
    test('넓은 폭: 대기 · 진행 · 완료 3열', async ($, on) => {
      const ui = await board($, on, NEW)
      expect(await ui.find({ type: 'Text', text: /^대기 \(2\)$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^진행 \(2\)$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^완료 \(2\)$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /▶ \[M2\] OAuth 콜백을 연결한다/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /⏸ \[M2\] 운영자 승인 계정을 기다린다/ })).toBeDefined()
    })
    test('좁은 폭: 진행 → 대기 → 완료 세로 순서', async ($, on) => {
      const t = await seen(await board($, on, NEW, 50))
      const i = (s: string) => t.indexOf(s)
      expect(i('"진행"')).toBeGreaterThan(-1)
      expect(i('"진행"')).toBeLessThan(i('"대기"'))
      expect(i('"대기"')).toBeLessThan(i('"완료 ("'))
    })
    test('완료는 접혀 있다가 펼치기 버튼으로 카드 표시', async ($, on) => {
      const ui = await board($, on, NEW)
      expect(await ui.find({ type: 'Text', text: /✓ M1 2건/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /DB 스키마를 만든다/ })).toBeUndefined()
      await ui.press({ key: 'done' })
      expect(await ui.find({ type: 'Text', text: /✓ \[M1\] DB 스키마를 만든다/ })).toBeDefined()
    })
    test('마일스톤별 보기: 체크리스트', async ($, on) => {
      const ui = await board($, on, NEW)
      await ui.press({ key: 'view' })
      expect(await ui.find({ type: 'Text', text: /⏸ M2 인증 \(0\/3\)/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /\[>\] M2-T1: OAuth/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /\[!\] M2-T2/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /M1-T1/ })).toBeUndefined() // 완료 마일스톤은 접힘
    })
    test('기존 형식 골: 추정 표시 안내', async ($, on) => {
      const ui = await board($, on, LEGACY)
      expect(await ui.find({ type: 'Text', text: /⏸ \[M2\] 3초 측정/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /추정했습니다/ })).toBeDefined()
    })
    test('답할 부탁이 있으면 맨 위 줄에서 한눈에 화면으로 간다', async ($, on) => {
      const ui = await board($, on, ASK)
      expect(await seen(ui)).toContain('답을 기다리는 부탁이 있습니다')
      await ui.press({ key: 'glance2' })
      expect(await seen(ui)).toContain('어디까지 왔나')
    })
  })

  test(`${surface} 입력창 위 줄: 한 줄 요약과 첫 부탁`, async ($, on) => {
    mockEngine(on, ASK)
    base(on)
    await $.command.run(RUN)
    const ui: any = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /^골 2단계 중 1단계 끝 · 내 차례 2$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^내 차례: 지도를 유료와 .* 외 1건$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /engine-base/ })).toBeDefined()
  })
}

test('기록만 있는 골: 내 차례로 세지 않고, 확인해 달라는 글을 보낸다', async ($, on) => {
  mockEngine(on, { ...NEW, '/w/goal/PROGRESS.md': BLOCKED_PROGRESS })
  const sent = catchPrompts(on)
  await $.command.run(RUN)
  const ui: any = await $.ui.mount(pane('terminal', 80))
  const t = await seen(ui)
  expect(t).toContain('확인이 필요한 기록')
  expect(t).not.toContain('내 차례')
  expect(t).toContain('예전 사유')
  await ui.press({ key: 'still' })
  expect(sent[0].text).toContain('- 기록: 예전 사유\n- 기록: 운영 계정 키가 없어')
})

test('답할 것이 없으면 지금 단계를, 끝나면 봐 주면 좋은 것을 보인다', async ($, on) => {
  const files: Record<string, string> = { ...NEW, '/w/goal/PLAN.md': PLAN_NEW.replace('- [!]', '- [ ]') }
  mockEngine(on, files)
  const sent = catchPrompts(on)
  await $.command.run(RUN)
  const ui: any = await $.ui.mount(pane('terminal', 80))
  expect(await seen(ui)).toContain('지금 답하실 부탁은 없습니다.')
  expect(await seen(ui)).toContain('지금 단계')
  expect(await seen(ui)).toContain('지금: OAuth 콜백을 연결한다')
  files['/w/goal/PLAN.md'] = DONE_PLAN
  files['/w/goal/VALIDATION.md'] = '## 사람 확인 항목\n- [!] H1: 화면을 견본과 비교한다\n'
  await $.command.run(RUN)
  expect(await seen(ui)).toContain('직접 봐 주시면 좋은 것이 한 가지 있습니다.')
  await ui.press({ key: 'look:0' })
  expect(sent[0].text).toContain('- 확인할 것: H1 화면을 견본과 비교한다')
})

test('두 번 누르면 두 번째는 버린다: 고른 답이 도로 풀리지 않고, 방금 열린 확인 상자가 읽기도 전에 넘어가지 않는다', async ($, on) => {
  mockEngine(on, ASK, 100, false)
  const clock = mock.clock(on, { now: 1000 })
  const sent = catchPrompts(on)
  await $.command.run(RUN)
  const ui: any = await $.ui.mount(pane('terminal', 80))
  await ui.press({ key: 'p:0:0' })
  await clock.advance(150)
  await ui.press({ key: 'p:0:0' })
  expect(await seen(ui)).toContain('고른 답 1개 보내기')
  await clock.advance(1000)
  await ui.press({ key: 'send' })
  await clock.advance(150)
  await ui.press({ key: 'go' })
  expect(sent.length).toBe(0)
  expect(await seen(ui)).toContain('보내기 전에 한 번만 더 봐 주세요')
  await clock.advance(1000)
  await ui.press({ key: 'go' })
  expect(sent.length).toBe(1)
})

test('보내기 줄은 방금 고른 부탁 바로 아래에, 보낸 뒤 알림은 보낸 부탁 바로 아래에 있다', async ($, on) => {
  mockEngine(on, ASK)
  catchPrompts(on)
  await $.command.run(RUN)
  const ui: any = await $.ui.mount(pane('terminal', 80))
  const inOrder = async (...words: string[]) => { const t = await seen(ui); const at = words.map(w => t.indexOf(w)); return at.every((x, i) => x >= 0 && (i === 0 || x > at[i - 1]!)) }
  const [one, two] = ['지도를 유료와 무료 중', '시험 문자를 받을 번호를']
  await ui.press({ key: 'p:1:0' })
  expect(await inOrder(one, two, '고른 답 1개 보내기', '어디까지 왔나')).toBe(true)
  await ui.press({ key: 'p:0:1' })
  expect(await inOrder(one, '고른 답 2개 보내기', two)).toBe(true)
  await ui.press({ key: 'p:0:1' })
  expect(await inOrder(one, two, '고른 답 1개 보내기')).toBe(true)
  await ui.press({ key: 'p:1:0' })
  await ui.press({ key: 'p:0:0' })
  await ui.press({ key: 'send' })
  expect(await inOrder(one, '보내기 전에 한 번만 더 봐 주세요', two)).toBe(true)
  await ui.press({ key: 'go' })
  expect(await inOrder(one, '보낸 답을 확인하는 중입니다.', two)).toBe(true)
})

test('물은 글의 답을 기다리는 동안에는 답을 고를 수 없는 까닭을 말한다', async ($, on) => {
  mockEngine(on, ASK)
  catchPrompts(on)
  await $.command.run(RUN)
  const ui: any = await $.ui.mount(pane('terminal', 80))
  await ui.press({ key: 'explain:0' })
  expect(await seen(ui)).toContain('먼저 보낸 글(「')
  expect(await seen(ui)).toContain('의 답이 끝나면 고를 수 있습니다.')
  expect(await ui.find({ type: 'Button', key: 'p:0:0' })).toBeUndefined()
})

describe('보낸 뒤 잠금', () => {
  const open = async ($: any, on: any, files: Record<string, string> = { ...ASK }) => {
    mockEngine(on, files)
    const sent = catchPrompts(on)
    on('turn.start', ($: any, e: any) => ({ turnId: e.turnId }))
    on('turn.complete', ($: any, e: any) => ({ text: e.answer }))
    await $.command.run(RUN)
    const ui: any = await $.ui.mount(pane('terminal', 80))
    return { ui, sent, files }
  }
  test('그 글로 시작한 턴이 끝날 때까지 모두 잠긴다. 하위 에이전트나 다른 글의 턴이 끝나는 것은 세지 않는다', async ($, on) => {
    base(on)
    const { ui, sent } = await open($, on)
    await ui.press({ key: 'p:0:1' })
    await ui.press({ key: 'send' })
    expect(await seen(ui)).toContain('보내신 답을 확인하는 중입니다.')
    expect(await seen(ui)).toContain('보낸 답 1 · 확인하는 중')
    expect(await seen(ui)).toContain('● ') // 무엇을 골라 보냈는지 남는다
    const band = await seen(await $.ui.mount({ ...BAND, surface: 'terminal' } as any))
    expect(band).toContain('보낸 답 1 확인하는 중 · 남은 부탁 1') // 답하지 않은 부탁만 센다
    expect(band).not.toContain('내 차례')
    for (const key of ['p:1:0', 'send', 'explain:1', 'still:1']) expect(await ui.find({ type: 'Button', key })).toBeUndefined()
    await (await turn($, 'other', '사람이 먼저 친 다른 말'))()
    await (await turn($, 'sub', sent[0].text, 'agent-1'))()
    expect(await seen(ui)).toContain('확인하는 중')
    const end = await turn($, 't1', sent[0].text)
    expect(await seen(ui)).toContain('확인하는 중')
    await end()
    expect(await ui.find({ type: 'Button', key: 'p:1:0' })).toBeDefined()
    expect(await seen(ui)).toContain('내 차례 2') // 기록이 그대로면 부탁도 그대로 남는다
  })
  test('보낸 부탁이 기록에서 풀리면 턴이 이어져도 남은 부탁에 답할 수 있다', async ($, on) => {
    const { ui, sent, files } = await open($, on)
    await ui.press({ key: 'p:0:1' })
    await ui.press({ key: 'send' })
    await turn($, 't1', sent[0].text)
    files['/w/goal/PROGRESS.md'] = PROGRESS_ASK.replace('- [!] Q1', '- [x] Q1')
    await $.command.run(RUN)
    expect(await seen(ui)).toContain('내 차례 1')
    expect(await ui.find({ type: 'Button', key: 'p:1:0' })).toBeDefined()
  })
  test('고른 답은 사람의 글로 한 번만 보낸다', async ($, on) => {
    const { ui, sent } = await open($, on)
    await ui.press({ key: 'p:0:1' })
    await ui.press({ key: 'send' })
    expect(sent.length).toBe(1)
    expect(sent[0].origin.asUser).toBe(true)
  })
  test('골이 도는 중에 물은 글은 도는 턴에 끼워 넣는다', async ($, on) => {
    const { ui, sent } = await open($, on, { ...NEW, '/w/goal/PLAN.md': PLAN_NEW.replace('- [!]', '- [ ]') })
    const end = await turn($, 'goal-turn', '/goal 진행')
    await ui.press({ key: 'explain' })
    expect(sent.length).toBe(1)
    expect(sent[0].turnId ?? 'goal-turn').toBe('goal-turn')
    expect(await seen(ui)).toContain('답은 이 대화에 나옵니다')
    await end()
    expect(await ui.find({ type: 'Button', key: 'explain' })).toBeDefined()
  })
  test('다른 창에서 이미 답한 부탁이면 한 번 알리고, 한 번 더 누르면 보낸다. 내 창의 답은 턴이 끝나면 지운다', async ($, on) => {
    const board = readBoard('/w/goal', { plan: PLAN_ASK, progress: PROGRESS_ASK, goalCommand: GOAL_COMMAND })
    const { about } = compose(board, { kind: 'answer', picks: [{ n: 0, id: 'Q1', label: '무료' }] }, 'claude') as { about: { id: string; was: string }[] }
    const theirs = { by: '다른 창', at: Date.now(), label: '무료', was: about[0]!.was }, kept: Record<string, any> = { 'sent:/w/goal#Q1': theirs }
    on('store.get', ($: any, e: any) => ({ value: kept[e.key] }))
    on('store.set', ($: any, e: any) => { kept[e.key] = e.value; return { value: undefined } })
    on('store.delete', ($: any, e: any) => { delete kept[e.key]; return { value: undefined } })
    on('session.id', () => ({ value: '이 창' }))
    const toasts: string[] = []
    on('ui.toast', ($: any, e: any) => { toasts.push(JSON.stringify(e)); return { value: undefined } })
    const { ui, sent } = await open($, on)
    await ui.press({ key: 'p:1:1' }) // 그 창이 답하지 않은 부탁은 그냥 간다
    await ui.press({ key: 'send' })
    expect([sent.length, toasts.length]).toEqual([1, 0])
    await (await turn($, 't0', sent[0].text))()
    expect(kept).toEqual({ 'sent:/w/goal#Q1': theirs }) // 제 쪽지만 지운다
    await ui.press({ key: 'p:0:0' }); await ui.press({ key: 'send' }); await ui.press({ key: 'go' })
    expect(sent.length).toBe(1)
    expect(toasts.join()).toContain('이미 답한 부탁입니다(「무료」)')
    await ui.press({ key: 'go' })
    expect(sent.length).toBe(2)
    expect(sent[1].text).toContain('- 답: 유료')
    expect(kept['sent:/w/goal#Q1'].by).toBe('이 창')
  })
  test('다른 창이 답했어도 기록에서 부탁이 달라졌거나 오래됐으면 막지 않는다', async ($, on) => {
    const old = { by: '다른 창', at: Date.now(), label: '무료', was: '{"그때":"다른 모습"}' }
    mock.store(on, { 'sent:/w/goal#Q1': old })
    on('session.id', () => ({ value: '이 창' }))
    const { ui, sent } = await open($, on)
    await ui.press({ key: 'p:0:1' })
    await ui.press({ key: 'send' })
    expect(sent.length).toBe(1)
  })
  const asked = readBoard('/w/goal', { plan: PLAN_ASK, progress: PROGRESS_ASK, goalCommand: GOAL_COMMAND }).asks
  const slip = (n: number, more: any = {}) => ({ by: '다른 창', at: Date.now(), label: asked[n]!.answers[1]!.label, was: JSON.stringify(asked[n]), ...more })
  const shared = (on: any, kept: Record<string, any>) => {
    on('store.get', ($: any, e: any) => ({ value: kept[e.key] })); on('store.set', ($: any, e: any) => { kept[e.key] = e.value; return { value: undefined } })
    on('store.delete', ($: any, e: any) => { delete kept[e.key]; return { value: undefined } }); on('store.keys', () => ({ value: Object.keys(kept) }))
    on('session.id', () => ({ value: '이 창' }))
    const toasts: any[] = []; on('ui.toast', ($: any, e: any) => { toasts.push(e); return { value: undefined } })
    return toasts
  }
  test('쪽지: 6시간이 지난 것은 보지 않는다', async ($, on) => {
    const toasts = shared(on, { 'sent:/w/goal#Q1': slip(0, { at: Date.now() - 7 * 3600_000 }) })
    const { ui, sent } = await open($, on)
    await ui.press({ key: 'p:0:0' }); await ui.press({ key: 'send' }); await ui.press({ key: 'go' })
    expect([sent.length, toasts.length]).toEqual([1, 0])
  })
  test('쪽지: 다른 창이 한 글로 둘에 답했으면 부탁마다 알린다. 하던 일이 글만 다듬은 것은 다룬 것이 아니다', async ($, on) => {
    const at = Date.now(), toasts = shared(on, { 'sent:/w/goal#Q1': slip(0, { at, was: JSON.stringify({ ...asked[0], why: '전의 까닭' }) }), 'sent:/w/goal#Q2': slip(1, { at }) })
    const { ui, sent } = await open($, on)
    await ui.press({ key: 'p:0:1' }); await ui.press({ key: 'send' })
    expect([sent.length, toasts.length]).toEqual([0, 1])
    await ui.press({ key: 'p:0:1' }); await ui.press({ key: 'p:1:0' }); await ui.press({ key: 'send' })
    expect([sent.length, toasts.length]).toEqual([0, 2])
    await ui.press({ key: 'send' })
    expect(sent.length).toBe(1)
  })
  test('쪽지: 한 번 더 누르라고 한 버튼이 그 자리에 그대로 있다', async ($, on) => {
    shared(on, { 'sent:/w/goal#Q1': slip(0) })
    const { ui, sent } = await open($, on)
    const under = async () => { const t = await seen(ui); return t.indexOf('고른 답 2개 보내기') > 0 && t.indexOf('고른 답 2개 보내기') < t.indexOf('시험 문자를 받을 번호를') }
    await ui.press({ key: 'p:1:0' }); await ui.press({ key: 'p:0:1' }) // 나중에 고른 첫째 부탁 아래에 보내기가 있다
    expect(await under()).toBe(true)
    await ui.press({ key: 'send' })
    expect([sent.length, await under()]).toEqual([0, true])
  })
  test('쪽지: 거절된 답, 기록에서 풀린 답, 끝난 대화의 답은 남기지 않는다', async ($, on) => {
    const kept: Record<string, any> = { 'sent:/w/goal#Q9': slip(0) }, texts: string[] = []
    let refuse = true
    shared(on, kept)
    const files: Record<string, string> = { ...ASK }
    mockEngine(on, files)
    on('prompt.submit', ($: any, e: any) => { texts.push(e.text); return refuse ? { drop: '안 됨' } : { text: e.text } })
    on('turn.start', ($: any, e: any) => ({ turnId: e.turnId })); on('turn.complete', ($: any, e: any) => ({ text: e.answer })); on('session.end', ($: any, e: any) => ({ sessionId: e.sessionId }))
    await $.command.run(RUN)
    const ui: any = await $.ui.mount(pane('terminal', 80))
    const mine = async () => { for (let i = 0; i < 20; i++) await seen(ui); return Object.keys(kept).filter(k => kept[k].by === '이 창') }
    await ui.press({ key: 'p:0:1' }); await ui.press({ key: 'send' })
    expect(await mine()).toEqual([])
    refuse = false
    await ui.press({ key: 'send' })
    expect(await mine()).toEqual(['sent:/w/goal#Q1'])
    await turn($, 't1', texts.at(-1)!)
    files['/w/goal/PROGRESS.md'] = PROGRESS_ASK.replace('- [!] Q1', '- [x] Q1')
    await $.command.run(RUN)
    expect(await mine()).toEqual([])
    await ui.press({ key: 'p:1:1' }); await ui.press({ key: 'send' })
    expect(await mine()).toEqual(['sent:/w/goal#Q2'])
    await ($ as any).session.end({ reason: 'other', sessionId: '이 창', resume: { id: 'x' } })
    expect(Object.keys(kept)).toEqual(['sent:/w/goal#Q9'])
  })
  test('이어서 누르면 멈출 때까지 한 번으로 보고, 시계가 뒤로 가도 누름을 버리지 않는다', async ($, on) => {
    mockEngine(on, { ...ASK }, 100, false)
    let now = 5_000_000
    on('clock.now', () => ({ value: now }))
    await $.command.run(RUN)
    const ui: any = await $.ui.mount(pane('terminal', 80))
    for (const t of [0, 300, 300]) { now += t; await ui.press({ key: 'p:0:1' }) }
    expect(await ui.find({ type: 'Button', key: 'send' })).toBeDefined() // 셋째까지 세면 고른 답이 도로 풀린다
    now -= 3_600_000
    await ui.press({ key: 'p:0:1' })
    expect(await ui.find({ type: 'Button', key: 'send' })).toBeUndefined()
  })
  test('기다리지 않고 풀 수 있고, 거절되면 잠그지 않는다', async ($, on) => {
    mockEngine(on, ASK)
    let refuse = false
    on('prompt.submit', ($: any, e: any) => (refuse ? { drop: '안 됨' } : { text: e.text }))
    const toasts: string[] = []
    on('ui.toast', ($: any, e: any) => { toasts.push(JSON.stringify(e)); return { value: undefined } })
    await $.command.run(RUN)
    const ui: any = await $.ui.mount(pane('terminal', 80))
    await ui.press({ key: 'explain:0' })
    expect(await seen(ui)).toContain('보낸 글: 「쉬운 설명」. 답은 이 대화에 나옵니다.')
    await ui.press({ key: 'free' })
    refuse = true
    await ui.press({ key: 'p:0:1' })
    await ui.press({ key: 'send' })
    expect(toasts.join()).toContain('보내지 못했습니다')
    expect(await ui.find({ type: 'Button', key: 'send' })).toBeDefined() // 고른 답도 그대로 있다
  })
})

describe('여러 골과 차례를 기다리는 글', () => {
  const SHOP = { '/w/shop/PLAN.md': PLAN_ASK.replace('주차 안내 앱', '쇼핑몰'), '/w/shop/PROGRESS.md': PROGRESS_ASK, '/w/shop/goal-command.md': '/goal 쇼핑몰을 끝낸다\n' }
  const open = async ($: any, on: any, files: Record<string, string>, args = '') => {
    mockEngine(on, files)
    on('turn.start', ($: any, e: any) => ({ turnId: e.turnId }))
    on('turn.complete', ($: any, e: any) => ({ text: e.answer }))
    await $.command.run({ ...RUN, args })
    return (await $.ui.mount(pane('terminal', 80))) as any
  }
  test('고른 답은 그 골에만 남는다. 다른 골을 열면 아무것도 골라져 있지 않다', async ($, on) => {
    const sent = catchPrompts(on)
    const ui = await open($, on, { ...ASK, ...SHOP })
    await ui.press({ key: 'p:1:0' })
    await $.command.run({ ...RUN, args: 'shop' })
    expect(await seen(ui)).toContain('쇼핑몰')
    expect(await seen(ui)).toContain('○ 했어요')
    await ui.press({ key: 'p:0:1' })
    await ui.press({ key: 'send' })
    expect(sent[0].text).toContain('골 폴더: /w/shop\n- 질문: Q1')
    expect(sent[0].text).not.toContain('Q2')
  })
  test('질문이 바뀌면 골라 둔 답을 버리고, 위에 새 부탁이 끼어들면 그대로 둔다', async ($, on) => {
    const files: Record<string, string> = { ...ASK }
    const ui = await open($, on, files)
    await ui.press({ key: 'p:0:1' })
    files['/w/goal/PROGRESS.md'] = PROGRESS_ASK.replace('- [!] Q1', '- [!] Q3 · M2-T3 · 2026-12-31\n  - 부탁: 새 부탁\n  - 답: 네 | 아니요\n  - 주의: 없음\n- [!] Q1')
    await $.command.run(RUN)
    expect(await seen(ui)).toContain('고른 답 1개 보내기')
    files['/w/goal/PROGRESS.md'] = PROGRESS_ASK.replace('지도를 유료와 무료 중 어느 쪽으로 쓸지 골라 주세요.', '지도를 매달 9달러짜리로 바꿀까요?')
    await $.command.run(RUN)
    expect(await seen(ui)).not.toContain('고른 답 1개')
  })
  test('질문은 그대로인데 답의 뜻이 바뀌어도 골라 둔 답을 버린다', async ($, on) => {
    const files: Record<string, string> = { ...ASK }
    const ui = await open($, on, files)
    await ui.press({ key: 'p:0:0' })
    expect(await seen(ui)).toContain('고른 답 1개 보내기')
    files['/w/goal/PROGRESS.md'] = PROGRESS_ASK.replace('한 달 9달러, 하루 10만 번까지', '한 달 90달러, 하루 10만 번까지')
    await $.command.run(RUN)
    expect(await seen(ui)).not.toContain('고른 답 1개')
  })
  test('잠금은 답을 보낸 골의 것이다. 다른 골에 "답을 보냈다"고 하지 않고, 그 골을 열어도 풀리지 않는다', async ($, on) => {
    const sent = catchPrompts(on)
    const ui = await open($, on, { ...ASK, ...SHOP, '/w/shop/PROGRESS.md': PROGRESS_ASK.replace('- [!] Q1', '- [x] Q1') })
    await ui.press({ key: 'p:0:1' })
    await ui.press({ key: 'send' })
    const end = await turn($, 't1', sent[0].text)
    await $.command.run({ ...RUN, args: 'shop' })
    const t = await seen(ui)
    expect(t).toContain('내 차례 1')
    expect(t).not.toContain('확인하는 중')
    expect(t).toContain('보낸 글: 「무료」 (다른 골)')
    await $.command.run({ ...RUN, args: 'goal' })
    expect(await seen(ui)).toContain('보낸 답 1 · 확인하는 중 / 남은 부탁 1')
    await end()
    expect(await seen(ui)).toContain('내 차례 2')
  })
  test('하던 일을 기다리는 답: 곧 전달된다고 말하고, 다시 골라 보내도 같은 답이 두 번 가지 않는다', async ($, on) => {
    const texts: string[] = []
    const go: (() => void)[] = []
    on('prompt.submit', async ($: any, e: any) => { texts.push(e.text); await new Promise<void>(ok => go.push(ok)); return { text: e.text } })
    const ui = await open($, on, ASK)
    const busy = await turn($, 'busy', '다른 일')
    await ui.press({ key: 'p:0:1' })
    const until = async (n: number) => { for (let i = 0; i < 200 && texts.length < n; i++) await seen(ui) }
    const one = ui.press({ key: 'send' })
    await until(1)
    expect(await seen(ui)).toContain('보낸 답은 AI가 하던 일을 마치면 전달됩니다.')
    expect(await seen(ui)).toContain('먼저 보낸 답도 그대로 전달됩니다')
    await ui.press({ key: 'free' })
    await ui.press({ key: 'p:1:0' })
    const two = ui.press({ key: 'send' })
    await until(2)
    expect(texts[1]).toContain('질문: Q2')
    expect(texts[1]).not.toContain('Q1')
    await busy()
    const first = await turn($, 't1', texts[0]!)
    go[0]!()
    await first() // 먼저 보낸 답의 턴이 끝나도 나중에 보낸 답의 잠금은 그대로다
    expect(await seen(ui)).toContain('확인하는 중')
    const second = await turn($, 't2', texts[1]!)
    go[1]!()
    await Promise.all([one, two])
    await second()
    expect(await seen(ui)).toContain('내 차례 2')
  })
  test('미룬 답도 받은 쪽이 까닭을 적으면 턴이 이어져도 남은 부탁에 답할 수 있다', async ($, on) => {
    const sent = catchPrompts(on)
    const files: Record<string, string> = { ...ASK }
    const ui = await open($, on, files)
    await ui.press({ key: 'p:1:1' })
    await ui.press({ key: 'send' })
    await turn($, 't1', sent[0].text)
    files['/w/goal/PROGRESS.md'] = ''
    await $.command.run(RUN)
    files['/w/goal/PROGRESS.md'] = PROGRESS_ASK
    await $.command.run(RUN)
    expect(await seen(ui)).toContain('확인하는 중') // 기록을 다시 쓰느라 잠시 빈 것은 풀린 것이 아니다
    files['/w/goal/PROGRESS.md'] = PROGRESS_ASK.replace('본인만 넣을 수 있습니다.', '본인만 넣을 수 있습니다. 2026-12-31에 미뤘습니다.')
    await $.command.run(RUN)
    expect(await seen(ui)).toContain('내 차례 2')
  })
  test('답을 보낸 뒤 골이 다시 시작돼도 보던 골에 머문다. 다른 골의 /goal이면 옮겨 간다', async ($, on) => {
    on('command.run', { command: 'goal' }, () => ({ text: 'goal-core' }))
    const ui = await open($, on, { ...NEW, ...SHOP }, 'shop')
    await $.command.run({ ...RUN, command: 'goal', args: '쇼핑몰을 끝낸다' })
    expect(await seen(ui)).toContain('쇼핑몰')
    await $.command.run({ ...RUN, command: 'goal', args: '다른 골을 끝낸다' })
    expect(await seen(ui)).not.toContain('쇼핑몰')
  })
  test('두 번째 골을 시작하면 그 골의 보드로 옮긴다. /goal 줄이 앞의 골과 거의 같거나 아주 같아도 최근에 바뀐 골을 연다', async ($, on) => {
    const LONG = `/goal PLAN.md의 모든 작업이 \`[x]\`이면 완료다. ${'각 검증 명령의 실제 출력을 보인다. '.repeat(12)}먼저 `
    on('command.run', { command: 'goal' }, () => ({ text: 'goal-core' }))
    const files: Record<string, string> = { ...ASK, ...SHOP, '/w/goal/PLAN.md': PLAN_ASK.replace(/\[[ !]\]/g, '[x]'), '/w/goal/PROGRESS.md': '' }
    mockEngine(on, files, path => (path.startsWith('/w/shop') ? 200 : 100))
    const ui: any = await $.ui.mount(pane('terminal', 80))
    for (const [one, two] of [[`${LONG}01_PRD.md를 읽는다.`, `${LONG}02_PRD.md를 읽는다.`], [LONG, LONG]] as const) {
      files['/w/goal/goal-command.md'] = `${one}\n`; files['/w/shop/goal-command.md'] = `${two}\n`
      await $.command.run({ ...RUN, args: 'goal' })
      expect(await seen(ui)).toContain('주차 안내 앱')
      await $.command.run({ ...RUN, command: 'goal', args: two.slice('/goal '.length).trim() })
      expect(await seen(ui)).toContain('쇼핑몰')
      if (one === two) continue
      await $.command.run({ ...RUN, command: 'goal', args: one.slice('/goal '.length).trim() }) // 오래된 골도 자기 줄로 다시 시작하면 그 골을 연다
      expect(await seen(ui)).toContain('주차 안내 앱')
    }
  })
  for (const args of ['모든 작업이 끝나면 완료다.', '모든 작업이 끝나면 완료다. 끝까지 한다.']) test(`답을 받은 대화가 골을 다시 시작하면 더 최근에 바뀐 다른 골이 있어도 답한 골에 머문다: "${args}"`, async ($, on) => {
    const sent = catchPrompts(on), line = '/goal 모든 작업이 끝나면 완료다.\n'
    on('command.run', { command: 'goal' }, () => ({ text: 'goal-core' }))
    on('turn.start', ($: any, e: any) => ({ turnId: e.turnId }))
    on('turn.complete', ($: any, e: any) => ({ text: e.answer }))
    mockEngine(on, { ...ASK, ...SHOP, '/w/goal/goal-command.md': line, '/w/shop/goal-command.md': line }, path => (path.startsWith('/w/shop') ? 200 : 100))
    await $.command.run({ ...RUN, args: 'goal' })
    const ui: any = await $.ui.mount(pane('terminal', 80))
    await ui.press({ key: 'p:0:1' })
    await ui.press({ key: 'send' })
    await (await turn($, 't1', sent[0].text))()
    await $.command.run({ ...RUN, command: 'goal', args })
    expect(await seen(ui)).toContain('주차 안내 앱')
    await (await turn($, 't2', '두 번째 골을 만들어 줘'))() // 다른 말로 시작한 턴 뒤의 /goal은 그 글과 상관이 없다
    await $.command.run({ ...RUN, command: 'goal', args: '모든 작업이 끝나면 완료다.' })
    expect(await seen(ui)).toContain('쇼핑몰')
  })
  test('차례를 기다리는 동안 다른 골의 보드를 열어 두었어도, 하던 일이 다듬은 부탁 때문에 풀리지 않는다', async ($, on) => {
    const sent = catchPrompts(on)
    const files: Record<string, string> = { ...ASK, ...SHOP }
    const ui = await open($, on, files, 'goal')
    await turn($, 'busy', '다른 일')
    await ui.press({ key: 'p:1:1' })
    await ui.press({ key: 'send' })
    await $.command.run({ ...RUN, args: 'shop' })
    files['/w/goal/PROGRESS.md'] = PROGRESS_ASK.replace('본인만 넣을 수 있습니다.', '본인만 넣을 수 있습니다. 국번까지 적습니다.')
    await turn($, 't1', sent[0].text)
    expect(await seen(ui)).toContain('쇼핑몰') // 보던 골은 그대로다
    await $.command.run({ ...RUN, args: 'goal' })
    expect(await seen(ui)).toContain('보낸 답 1 · 확인하는 중')
  })
  test('먼저 보낸 답이 거절돼도 그 뒤에 보낸 답의 잠금은 그대로다', async ($, on) => {
    const texts: string[] = [], end: ((v: any) => void)[] = []
    on('prompt.submit', async ($: any, e: any) => { texts.push(e.text); return await new Promise(ok => end.push(ok)) })
    on('ui.toast', () => ({ value: undefined }))
    const ui = await open($, on, { ...ASK })
    const until = async (n: number) => { for (let i = 0; i < 300 && texts.length < n; i++) await seen(ui) }
    await turn($, 'busy', '다른 일')
    await ui.press({ key: 'p:0:1' }); const one = ui.press({ key: 'send' }); await until(1)
    await ui.press({ key: 'free' })
    await ui.press({ key: 'p:1:0' }); const two = ui.press({ key: 'send' }); await until(2)
    end[0]!({ drop: '안 됨' }); await one
    expect(await ui.find({ type: 'Button', key: 'p:1:1' })).toBeUndefined()
    end[1]!({ drop: '안 됨' }); await two
    expect(await ui.find({ type: 'Button', key: 'p:1:1' })).toBeDefined() // 제 글이 거절되면 풀린다
  })
  test('차례를 기다리는 답은 하던 일이 부탁을 다듬어도 잠겨 있다. 전해진 뒤에 까닭이 적히면 풀린다', async ($, on) => {
    const sent = catchPrompts(on)
    const files: Record<string, string> = { ...ASK }
    const ui = await open($, on, files)
    await turn($, 'busy', '다른 일')
    await ui.press({ key: 'p:1:1' })
    await ui.press({ key: 'send' })
    files['/w/goal/PROGRESS.md'] = PROGRESS_ASK.replace('본인만 넣을 수 있습니다.', '본인만 넣을 수 있습니다. 국번까지 적습니다.')
    await $.command.run(RUN)
    expect(await seen(ui)).toContain('보낸 답 1 · 확인하는 중')
    await turn($, 't1', sent[0].text)
    await $.command.run(RUN)
    expect(await seen(ui)).toContain('보낸 답 1 · 확인하는 중') // 기다리는 동안 다듬은 것은 받은 쪽이 다룬 것이 아니다
    files['/w/goal/PROGRESS.md'] = PROGRESS_ASK.replace('본인만 넣을 수 있습니다.', '본인만 넣을 수 있습니다. 국번까지 적습니다. 2026-12-31에 미뤘습니다.')
    await $.command.run(RUN)
    expect(await seen(ui)).toContain('내 차례 2')
  })
  test('차례를 기다리는 사이 부탁이 모두 풀려도 갇히지 않는다. 기다리는 질문은 기다린다고 말한다', async ($, on) => {
    catchPrompts(on)
    const files: Record<string, string> = { ...ASK }
    const ui = await open($, on, files)
    await turn($, 'busy', '다른 일')
    await ui.press({ key: 'still:0' })
    expect(await seen(ui)).toContain('AI가 하던 일을 마치면 전달되고, 답은 이 대화에 나옵니다.')
    await ui.press({ key: 'free' })
    await ui.press({ key: 'p:0:1' })
    await ui.press({ key: 'send' })
    files['/w/goal/PROGRESS.md'] = '' // 기록을 다시 쓰는 중
    await $.command.run(RUN)
    expect(await ui.find({ type: 'Button', key: 'free' })).toBeDefined()
    files['/w/goal/PROGRESS.md'] = PROGRESS_ASK.replace(/- \[!\] Q/g, '- [x] Q')
    await $.command.run(RUN)
    expect(await seen(ui)).not.toContain('확인하는 중')
    expect(await ui.find({ type: 'Button', key: 's:1' })).toBeDefined()
  })
  test('경로 끝에 /가 붙어도 같은 보드다: 위 폴더의 루프 질문이 빠지지 않는다', async ($, on) => {
    mockEngine(on, { ...NEW, '/w/LOOP.md': LOOP_GATE.replace('validation: VALIDATION.md', 'validation: goal/VALIDATION.md') })
    for (const args of ['goal', 'goal/', './goal/', '/w/goal//']) expect(JSON.stringify(await $.command.run({ ...RUN, args }))).toContain('루프가 답을 기다림')
  })
  test('답을 모두 보냈으면 탭도 작업판도 입력창 위 줄도 내 차례라고 하지 않는다', async ($, on) => {
    catchPrompts(on)
    base(on)
    const ui = await open($, on, ASK)
    await ui.press({ key: 'p:0:1' })
    await ui.press({ key: 'p:1:0' })
    await ui.press({ key: 'send' })
    expect(await seen(ui)).toContain('답을 확인하는 중')
    await ui.press({ key: 'work' })
    const all = (await seen(ui)) + (await seen(await $.ui.mount({ ...BAND, surface: 'terminal' } as any)))
    expect(all).not.toContain('내 차례')
    expect(all).not.toContain('한눈에 2')
    expect(all).toContain('보낸 답 2 확인하는 중')
  })
  test('기록에 색 코드가 섞여도 화면이 비지 않는다', async ($, on) => {
    const ui = await open($, on, { ...ASK, '/w/goal/PROGRESS.md': `${PROGRESS_ASK}\n## 마지막 검증 결과\n\n\u001b[32m✓\u001b[39m 12 tests passed\u0007\n` })
    await ui.press({ key: 'work' })
    expect(await seen(ui)).toContain('최근 검증: ')
    expect(await seen(ui)).toContain('✓ 12 tests passed')
  })
})

test('작업판 카드: 누르면 행동 줄이 펼쳐지고, 버튼으로 이 세션에 보내고, 답이 끝날 때까지 잠근다', async ($, on) => {
  mockEngine(on, ASK)
  const sent = catchPrompts(on)
  await $.command.run(RUN)
  const ui: any = await $.ui.mount(pane('terminal', 90))
  await ui.press({ key: 'work' })
  await ui.press({ key: 't:2:M2-T1' })
  const t = await seen(ui)
  expect(t).not.toContain('승인하고 진행')
  expect(t).toContain('이 작업은 내 답을 기다립니다')
  await ui.press({ key: 'a:2:M2-T1:0' })
  expect(sent.length).toBe(1)
  expect(sent[0].text).toContain('[playmaker · M2-T1]')
  expect(sent[0].text).toContain('골 폴더: /w/goal')
  await ui.press({ key: 't:2:M2-T3' })
  expect(await ui.find({ type: 'Button', key: 'a:2:M2-T3:0' })).toBeUndefined()
  expect(await seen(ui)).toContain('답이 끝나면 보낼 수 있습니다')
})

test('작업판 직접 쓰기: 입력칸 Enter로 보내고, 못 보내면 쓴 글을 지우지 않는다', async ($, on) => {
  mockEngine(on, NEW)
  const sent = catchPrompts(on)
  await $.command.run(RUN)
  const ui: any = await $.ui.mount(pane('terminal', 90))
  await ui.press({ key: 'work' })
  await ui.press({ key: 't:2:M2-T1' })
  await ui.press({ key: 'w:2:M2-T1' })
  await ui.input({ key: 'in:2:M2-T1', text: '콜백 URL은 /auth/cb로 해 주세요', kind: 'submit' })
  expect(sent.length).toBe(1)
  expect(sent[0].text).toContain('[playmaker · M2-T1]')
  expect(sent[0].text).toContain('콜백 URL은 /auth/cb로 해 주세요')
})

test('작업판 직접 쓰기: 거절되면 쓴 글을 지우지 않는다', async ($, on) => {
  mockEngine(on, NEW)
  on('prompt.submit', () => ({ drop: '안 됨' }))
  on('ui.toast', () => ({ value: undefined }))
  await $.command.run(RUN)
  const ui: any = await $.ui.mount(pane('terminal', 90))
  await ui.press({ key: 'work' })
  await ui.press({ key: 't:2:M2-T1' })
  await ui.press({ key: 'w:2:M2-T1' })
  const r: any = await ui.input({ key: 'in:2:M2-T1', text: '쓰던 글', kind: 'submit' })
  expect(r.value).toBe('쓰던 글')
  expect(await ui.find({ type: 'Input', key: 'in:2:M2-T1' })).toBeDefined()
})

test('웹 보드: Paseo 세션을 넘기고, 골마다 다른 키를 쓰되 같은 폴더는 어떻게 적어도 같은 키다', async ($, on) => {
  mockEngine(on, { ...NEW, '/w/goal2/PLAN.md': PLAN_NEW, '/w/goal2/PROGRESS.md': PROGRESS_NEW })
  const runs: string[][] = []
  on('env.get', ($: any, e: any) => ({ value: ({ PASEO_AGENT_ID: 'agent-1', PASEO_CLI: '/bin/paseo', PASEO_AGENT_CWD: '/w' } as Record<string, string>)[e.name] }))
  on('process.run', ($: any, e: any) => { runs.push([...e.argv]); return { value: { exitCode: 0, stdout: 'URL http://127.0.0.1:4778/ started\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } })
  on('mcp.call', () => ({ value: { content: [{ type: 'text', text: '{}' }], isError: false } }))
  for (const args of ['web goal', 'web goal/', 'web ./goal', 'web /w/x/../goal/', 'web goal2']) await $.command.run({ ...RUN, args })
  expect(runs[0]!.slice(5)).toEqual(['agent-1', '/bin/paseo', '/w', 'explicit'])
  expect(new Set(runs.slice(0, 4).map(a => `${a[2]} ${a[4]}`)).size).toBe(1)
  expect(runs[0]![4] === runs[4]![4]).toBe(false)
})

test('한글 폴더 이름이 풀어쓴 꼴로 저장돼 있어도 모아써서 부르면 같은 폴더로 본다. 보드가 둘 뜨지 않게', async ($, on) => {
  const app = '주차앱'.normalize('NFD'), dirs = [`/w/${app}`, `/w/x/y/z/${app}`, `/out/${app}`]
  mockEngine(on, Object.fromEntries(dirs.flatMap(d => [[`${d}/PLAN.md`, PLAN_NEW], [`${d}/PROGRESS.md`, PROGRESS_NEW]])))
  const runs: string[] = []
  on('process.run', ($: any, e: any) => { runs.push(e.argv[2]); return { value: { exitCode: 0, stdout: 'URL http://127.0.0.1:4778/ started\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } })
  for (const args of ['web 주차앱', 'web', 'web x/y/z/주차앱', 'web /out/주차앱/']) await $.command.run({ ...RUN, args })
  expect(runs).toEqual([dirs[0], dirs[0], dirs[1], dirs[2]])
})

// 맥: 폴더 이름은 풀어쓴 꼴로 적혀 있고, 어느 꼴로 불러도 열리며, Claude Code는 시작 폴더를 모아쓴 꼴로 알려 준다
describe('맥에서 풀어쓴 이름으로 만든 한글 폴더: 어떻게 불러도 보드는 하나다', () => {
  const NAME = '주차앱', LINE = GOAL_COMMAND.replace('/goal ', '').trim()
  const start = (on: any, cwd: string) => {
    const at = `/w/${NAME.normalize('NFD')}/PRD`, runs: string[] = []
    mockEngine(on, { [`${at}/PLAN.md`]: PLAN_ASK, [`${at}/PROGRESS.md`]: PROGRESS_ASK, [`${at}/goal-command.md`]: GOAL_COMMAND }, 100, true, cwd)
    on('env.get', ($: any, e: any) => ({ value: e.name === 'PASEO_AGENT_ID' ? 'agent-1' : undefined }))
    on('process.run', ($: any, e: any) => { if (e.argv[0] === 'sh') runs.push(`${e.argv[2]} ${e.argv[4]}`); return { value: { exitCode: 0, stdout: 'URL http://127.0.0.1:4778/ started\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } })
    on('mcp.call', () => ({ value: { content: [{ type: 'text', text: '{}' }], isError: false } }))
    on('tool.call', () => ({ result: { ref: 'x', result: 'ok', text: 'ok' } }))
    on('command.run', { command: 'goal' }, () => ({ text: 'goal-core' }))
    return runs
  }
  for (const [where, cwd, typed] of [['그 폴더 안에서', `/w/${NAME}`, 'PRD'], ['그 위 폴더에서', '/w', `${NAME}/PRD`]] as const) test(`${where} 켰을 때: 저절로 찾은 것, 적은 것, AI가 쓴 것, /goal`, async ($, on) => {
    const runs = start(on, cwd)
    const ui: any = await $.ui.mount(pane('terminal', 80))
    for (const args of ['web', `web ${typed}`, `web ${typed.normalize('NFD')}`]) await $.command.run({ ...RUN, args })
    await ($ as any).tool.call({ tool: 'Write', file_path: `/w/${NAME}/PRD/goal-command.md`, content: 'x' })
    await $.command.run({ ...RUN, command: 'goal', args: LINE })
    for (let i = 0; i < 200 && runs.length < 4; i++) await seen(ui)
    await $.command.run({ ...RUN, args: 'web' })
    expect([runs.length, new Set(runs).size]).toEqual([5, 1])
  })
})

test('Paseo에서 이 골의 /goal을 돌리면 그 대화가 답을 받는다. 다른 /goal이나 세션 시작은 받던 대화를 바꾸지 않는다', async ($, on) => {
  mockEngine(on, ASK)
  const modes: string[] = []
  on('env.get', ($: any, e: any) => ({ value: ({ PASEO_AGENT_ID: 'agent-1', PASEO_CLI: '/bin/paseo', PASEO_AGENT_CWD: '/w' } as Record<string, string>)[e.name] }))
  on('process.run', ($: any, e: any) => { modes.push(e.argv.at(-1)); return { value: { exitCode: 0, stdout: 'URL http://127.0.0.1:4778/ started\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } })
  on('mcp.call', () => ({ value: { content: [{ type: 'text', text: '{}' }], isError: false } }))
  on('command.run', { command: 'goal' }, () => ({ text: 'goal-core' }))
  const ui: any = await $.ui.mount(pane('terminal', 80))
  const until = async (n: number) => { for (let i = 0; i < 200 && modes.length < n; i++) await seen(ui) }
  await $.command.run({ ...RUN, command: 'goal', args: GOAL_COMMAND.replace('/goal ', '').trim() })
  await until(1)
  await $.command.run({ ...RUN, command: 'goal', args: '다른 일을 끝낸다' })
  await until(2)
  expect(modes).toEqual(['explicit', 'auto'])
})

describe('Paseo: /goal 줄이 같은 골이 둘일 때', () => {
  const LINE = '모든 작업이 끝나면 완료다.'
  const SHOP = { '/w/shop/PLAN.md': PLAN_ASK.replace('주차 안내 앱', '쇼핑몰'), '/w/shop/PROGRESS.md': PROGRESS_ASK, '/w/shop/goal-command.md': `/goal ${LINE}\n` }
  const open = async ($: any, on: any, more: Record<string, string> = {}) => {
    mockEngine(on, { ...ASK, ...SHOP, '/w/goal/goal-command.md': `/goal ${LINE}\n`, ...more }, path => (path.startsWith('/w/shop') ? 200 : 100)) // 쇼핑몰이 더 최근에 바뀌었다
    const runs: string[] = []
    on('turn.start', ($: any, e: any) => ({ turnId: e.turnId }))
    on('turn.complete', ($: any, e: any) => ({ text: e.answer }))
    on('env.get', ($: any, e: any) => ({ value: ({ PASEO_AGENT_ID: 'agent-1', PASEO_CLI: '/bin/paseo', PASEO_AGENT_CWD: '/w' } as Record<string, string>)[e.name] }))
    on('process.run', ($: any, e: any) => { if (e.argv[0] === 'sh') runs.push(`${e.argv[2]} ${e.argv.at(-1)}`); return { value: { exitCode: 0, stdout: 'URL http://127.0.0.1:4778/ started\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } })
    on('mcp.call', () => ({ value: { content: [{ type: 'text', text: '{}' }], isError: false } }))
    on('command.run', { command: 'goal' }, () => ({ text: 'goal-core' }))
    const ui: any = await $.ui.mount(pane('terminal', 80))
    return async (args: string) => { const n = runs.length; await $.command.run({ ...RUN, command: 'goal', args }); for (let i = 0; i < 200 && runs.length === n; i++) await seen(ui); return runs.slice(n).join() }
  }
  test('웹 보드에서 온 답이 다시 시작한 골이면 그 글의 골이 이 대화를 받는 곳으로 삼는다. 가릴 수 없으면 받던 대화를 옮기지 않는다', async ($, on) => {
    const goal = await open($, on)
    await (await turn($, 't1', '[playmaker] 부탁에 대한 답입니다.\n골 폴더: /w/goal\n- 질문: Q1 지도\n- 답: 무료'))()
    expect(await goal(LINE)).toBe('/w/goal explicit')
    await (await turn($, 't2', '이어서 해 줘'))()
    expect(await goal(LINE)).toBe('/w/shop auto')
  })
  test('다 끝난 골은 줄이 같아도 세지 않는다. 더 최근에 바뀌었어도 안 끝난 골이다', async ($, on) => {
    const goal = await open($, on, { '/w/shop/PLAN.md': SHOP['/w/shop/PLAN.md'].replace(/\[[ !]\]/g, '[x]'), '/w/shop/PROGRESS.md': '# PROGRESS\n' })
    expect(await goal(LINE)).toBe('/w/goal explicit')
  })
  const deep = '/w/a/b/c/new' // 찾는 범위(두 단계)보다 깊은 골
  const DEEP = Object.fromEntries(Object.entries(SHOP).map(([k, v]) => [k.replace('/w/shop', deep), v]))
  const over = (dir: string) => ({ [`${dir}/PLAN.md`]: PLAN_ASK.replace(/\[[ !]\]/g, '[x]'), [`${dir}/PROGRESS.md`]: '# PROGRESS\n' })
  const files = ($: any, on: any) => { on('tool.call', () => ({ result: { ref: 'x', result: 'ok', text: 'ok' } })); return (tool: string, file_path: string, more = {}) => $.tool.call({ tool, file_path, ...(tool === 'Write' ? { content: 'x' } : {}), ...more }) }
  test('찾는 범위보다 깊이 있어도 이 대화가 방금 쓴 골이면 그 골이다. 줄이 같은 지난 골의 답을 이 대화로 끌어오지 않는다', async ($, on) => {
    const use = files($, on), goal = await open($, on, DEEP)
    await use('Write', `${deep}/goal-command.md`)
    await use('Read', '/w/shop/readme.md') // 골 문서가 아니면 세지 않는다
    expect(await goal(LINE)).toBe(`${deep} explicit`)
  })
  test('깊이 있는 골을 읽기만 했거나 /clear 뒤에 이어 가도 그 골을 찾는다. 줄이 같은 골이 또 있으면 받던 대화는 옮기지 않는다', async ($, on) => {
    on('session.end', ($: any, e: any) => ({ sessionId: e.sessionId }))
    const use = files($, on), goal = await open($, on, { ...DEEP, ...over('/w/goal'), ...over('/w/shop') })
    await use('Read', `${deep}/PROGRESS.md`)
    expect(await goal(LINE)).toBe(`${deep} explicit`) // 안 끝난 골은 이것뿐이다
    await use('Write', `${deep}/PROGRESS.md`)
    await ($ as any).session.end({ reason: 'clear', sessionId: '이 창', resume: { id: 'x' } })
    expect(await goal(LINE)).toBe(`${deep} explicit`)
  })
  test('이 대화가 쓴 골이 끝났으면, 줄이 같은 다른 골을 시작할 때 그 골을 연다', async ($, on) => {
    const use = files($, on), goal = await open($, on, over('/w/goal'))
    await use('Edit', '/w/goal/PROGRESS.md')
    expect(await goal(LINE)).toBe('/w/shop explicit')
  })
  test('읽기만 한 골, 하위 에이전트가 쓴 골, /clear 앞에 쓴 골로는 정하지 않는다. 가장 최근에 바뀐 골을 열되 받던 대화는 그대로 둔다', async ($, on) => {
    on('session.end', ($: any, e: any) => ({ sessionId: e.sessionId }))
    const use = files($, on), goal = await open($, on)
    await use('Read', '/w/goal/PLAN.md')
    expect(await goal(LINE)).toBe('/w/shop auto')
    await use('Write', '/w/goal/PLAN.md', { agentId: 'sub' })
    expect(await goal(LINE)).toBe('/w/shop auto')
    await use('Write', '/w/goal/PLAN.md')
    expect(await goal(LINE)).toBe('/w/goal explicit')
    await ($ as any).session.end({ reason: 'clear', sessionId: '이 창', resume: { id: 'x' } })
    expect(await goal(LINE)).toBe('/w/shop auto')
  })
  test('시작 폴더 밖의 골을 보드에 열어 두었으면, 골이 아닌 PLAN.md를 읽어도 그 골을 후보에서 빼지 않는다', async ($, on) => {
    const use = files($, on), goal = await open($, on, { '/out/app/PLAN.md': PLAN_ASK, '/out/app/PROGRESS.md': PROGRESS_ASK, '/out/app/goal-command.md': '/goal 바깥 골이 끝나면 완료다.\n', '/w/docs/PLAN.md': '# 계획' })
    await $.command.run({ ...RUN, args: '/out/app' })
    await use('Read', '/w/docs/PLAN.md')
    expect((await goal('바깥 골이 끝나면 완료다.')).split(',').at(-1)).toBe('/out/app explicit')
  })
  test('보드에서 온 글의 골 폴더가 사라졌으면 그 글로 정하지 않는다', async ($, on) => {
    const goal = await open($, on)
    await (await turn($, 't1', '[playmaker] 부탁에 대한 답입니다.\n골 폴더: /w/gone\n- 질문: Q1 지도\n- 답: 무료'))()
    expect(await goal('어느 골에도 없는 줄')).toBe('/w/shop auto')
  })
  test('여러 줄로 적힌 옛 골의 줄도 알아본다: 통째로, 첫 문단을 이어 붙여, 첫 줄만', async ($, on) => {
    const goal = await open($, on, { '/w/goal/goal-command.md': '# goal\n\n/goal 기준이 모두 통과하면 완료다.\n먼저 PRD를 읽는다.\n\n작업마다 기록한다.\n' })
    for (const args of ['기준이 모두 통과하면 완료다.\n먼저 PRD를 읽는다.\n\n작업마다 기록한다.', '기준이 모두 통과하면 완료다. 먼저 PRD를 읽는다.', '기준이 모두 통과하면 완료다.']) expect(await goal(args)).toBe('/w/goal explicit')
  })
})

test('작업판 카드는 작업 번호로 기억한다: 위에 새 작업이 끼어들어도 쓰던 글이 다른 작업으로 가지 않는다', async ($, on) => {
  const files: Record<string, string> = { ...ASK }
  mockEngine(on, files)
  const sent = catchPrompts(on)
  const toasts: string[] = []
  on('ui.toast', ($: any, e: any) => { toasts.push(JSON.stringify(e)); return { value: undefined } })
  await $.command.run(RUN)
  const ui: any = await $.ui.mount(pane('terminal', 90))
  await ui.press({ key: 'work' })
  await ui.press({ key: 't:2:M2-T3' })
  await ui.press({ key: 'w:2:M2-T3' })
  files['/w/goal/PLAN.md'] = PLAN_ASK.replace('- [!] M2-T1', '- [ ] M2-T4: 새로 끼어든 일\n- [!] M2-T1')
  await $.command.run(RUN)
  await ui.input({ key: 'in:2:M2-T3', text: '이건 빼 주세요', kind: 'submit' })
  expect(sent.length).toBe(1)
  expect(sent[0].text).toContain('[playmaker · M2-T3] 전체 확인을 돌린다')
  await ui.press({ key: 'free' })
  await ui.press({ key: 't:2:M2-T3' })
  files['/w/goal/PLAN.md'] = PLAN_ASK.replace('- [ ] M2-T3: 전체 확인을 돌린다\n', '')
  await ui.press({ key: 'a:2:M2-T3:0' }) // 화면을 다시 그리기 전에 기록에서 사라진 작업
  expect(sent.length).toBe(1)
  expect(toasts.join()).toContain('작업이 바뀌어 보내지 않았습니다')
  expect(await seen(ui)).not.toContain('전체 확인을 돌린다')
})

test('터미널 패널: 브라우저로 열기는 웹 서버를 켜고 open으로 열며 링크를 보여 준다', async ($, on) => {
  mockEngine(on, NEW)
  const runs: string[][] = []
  on('process.run', ($: any, e: any) => {
    runs.push([...e.argv])
    const out = e.argv[0] === 'sh' ? 'URL http://127.0.0.1:4777/ started\n' : ''
    return { value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await $.command.run(RUN)
  const ui: any = await $.ui.mount(pane('terminal', 90))
  await ui.press({ key: 'web' })
  expect(runs.some(a => a[0] === 'sh' && String(a[1]).endsWith('/web/start.sh'))).toBe(true)
  expect(runs.some(a => a[0] === 'open' && a[1] === 'http://127.0.0.1:4777/')).toBe(true)
  await ui.press({ key: 'work' })
  expect(JSON.stringify(await ui.drawn())).toContain('"type":"Link","props":{"href":"http://127.0.0.1:4777/"')
})

test('터미널 패널: 닫기는 pane을 닫고 입력창 위 요약 줄도 내린다', async ($, on) => {
  mockEngine(on, NEW)
  on('ui.render', { component: 'AbovePrompt' }, ($: any, e: any) => { const { Text } = $.ui.resolve(e); return <Text>engine-base</Text> })
  const closed: string[] = []
  on('ui.close', ($: any, e: any) => { closed.push(e.id); return { value: undefined } })
  await $.command.run(RUN)
  const ui: any = await $.ui.mount(pane('terminal', 90))
  await ui.press({ key: 'close' })
  expect(closed).toEqual(['playmaker'])
  const band: any = await $.ui.mount({ plugin: 'playmaker', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: true, maxRows: 3, bodyColumns: 80 } as any })
  expect(await band.find({ type: 'Text', text: /engine-base/ })).toBeDefined()
  expect(await band.find({ type: 'Text', text: /골 3단계/ })).toBeUndefined()
})


const withLoop = (loop: string, at = '/w/goal/LOOP.md') => ({ ...NEW, [at]: loop })

test('LOOP.md 없음: 루프 줄도 루프 행동도 없다', async ($, on) => {
  mockEngine(on, NEW)
  expect(JSON.stringify(await $.command.run(RUN))).not.toContain('루프')
  const ui: any = await $.ui.mount(pane('terminal', 90))
  await ui.press({ key: 'work' })
  await ui.press({ key: 't:2:M2-T1' })
  expect(await seen(ui)).not.toContain('접근 바꿔서 다시')
  expect(await seen(ui)).not.toContain('루프')
})

test('LOOP.md 있음(골 폴더 위 1단계): 요약·작업판·입력창 위 줄에 회차, 카드에 루프 행동', async ($, on) => {
  mockEngine(on, withLoop(LOOP.replace('validation: VALIDATION.md', 'validation: goal/VALIDATION.md'), '/w/LOOP.md'))
  base(on)
  expect(JSON.stringify(await $.command.run(RUN))).toContain('루프 회차 2 · 검증 3/5 · 사다리 2단')
  const ui: any = await $.ui.mount(pane('terminal', 90))
  await ui.press({ key: 'work' })
  expect(await seen(ui)).toContain('루프 회차 2')
  await ui.press({ key: 't:2:M2-T1' })
  expect(await seen(ui)).toContain('접근 바꿔서 다시')
  await ui.press({ key: 'done' })
  await ui.press({ key: 't:1:M1-T1' })
  expect(await seen(ui)).toContain('DoD 다시 판정')
  const band: any = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await band.find({ type: 'Text', text: /골 3단계 중 1단계 끝 .* 루프 회차 2/ })).toBeDefined()
})

test('누르기 직전에 작업 상태가 바뀌어 그 자리가 다른 행동이 됐으면 보내지 않는다', async ($, on) => {
  const files: Record<string, string> = withLoop(LOOP)
  mockEngine(on, files)
  const sent = catchPrompts(on)
  const toasts: string[] = []
  on('ui.toast', ($: any, e: any) => { toasts.push(JSON.stringify(e)); return { value: undefined } })
  await $.command.run(RUN)
  const ui: any = await $.ui.mount(pane('terminal', 90))
  await ui.press({ key: 'work' })
  await ui.press({ key: 't:2:M2-T2' })
  expect((await ui.find({ type: 'Button', key: 'a:2:M2-T2:2' })).props.label).toBe('보류')
  files['/w/goal/PLAN.md'] = PLAN_NEW.replace('- [!] M2-T2', '- [>] M2-T2') // 이제 세 번째 자리는 "접근 바꿔서 다시"다
  await ui.press({ key: 'a:2:M2-T2:2' })
  expect(sent.length).toBe(0)
  expect(toasts.join()).toContain('작업이 바뀌어 보내지 않았습니다')
})

test('위 폴더의 LOOP.md가 다른 골의 것이면 붙이지 않는다', async ($, on) => {
  mockEngine(on, withLoop(LOOP_GATE.replace('validation: VALIDATION.md', 'validation: other/VALIDATION.md'), '/w/LOOP.md'))
  const text = JSON.stringify(await $.command.run(RUN))
  expect(text).not.toContain('루프')
  expect(text).not.toContain('운영 계정을 실계정으로')
})

test('LOOP.md 질문만 있는 옛 루프: 확인이 필요한 기록으로 보인다', async ($, on) => {
  mockEngine(on, withLoop(LOOP_GATE))
  const text = JSON.stringify(await $.command.run(RUN))
  expect(text).toContain('**확인이 필요한 기록 1**')
  expect(text).toContain('운영 계정을 실계정으로 쓸까요')
  expect(text).not.toContain('내 차례')
})

test('LOOP.md done·깨진 형식: 루프 완료 / 보드는 그대로', async ($, on) => {
  const files: Record<string, string> = withLoop(LOOP_DONE)
  mockEngine(on, files)
  expect(JSON.stringify(await $.command.run(RUN))).toContain('루프 완료 · 회차 2 · 검증 5/5')
  files['/w/goal/LOOP.md'] = LOOP_BROKEN
  const text = JSON.stringify(await $.command.run(RUN))
  expect(text).toContain('3단계 중 1단계가 끝났습니다')
  expect(text).not.toContain('루프')
})

test('acceptance.json: 통과 수, 없으면 표시 없음, 깨졌으면 경고 한 줄', async ($, on) => {
  const files: Record<string, string> = { ...NEW }
  mockEngine(on, files)
  expect(JSON.stringify(await $.command.run(RUN))).not.toContain('완료 기준')
  files['/w/goal/acceptance.json'] = AC_JSON
  expect(JSON.stringify(await $.command.run(RUN))).toContain('완료 기준 2/3 통과')
  files['/w/goal/acceptance.json'] = '[{"id": '
  expect(JSON.stringify(await $.command.run(RUN))).toContain('완료 기준을 몇 개 통과했는지 읽지 못했습니다')
  const ui: any = await $.ui.mount(pane('terminal', 90))
  expect(await seen(ui)).not.toContain('완료 기준을 몇 개') // 답할 것이 아니라서 작업판에만 띄운다
  await ui.press({ key: 'work' })
  expect(await seen(ui)).toContain('완료 기준을 몇 개 통과했는지 읽지 못했습니다')
})

test('골 기록이 바뀌면 3초 안에 다시 읽는다: PROGRESS.md도 VALIDATION.md도', async ($, on) => {
  const files: Record<string, string> = { ...ASK }
  const times: Record<string, number> = {}
  mockEngine(on, files, path => times[path] ?? 100, false)
  const clock = mock.clock(on, { now: 1 })
  on('session.start', ($: any, e: any) => e)
  await $.session.start(START)
  const ui: any = await $.ui.mount(pane('terminal', 80))
  expect(await seen(ui)).toContain('내 차례 2')
  files['/w/goal/PROGRESS.md'] = PROGRESS_ASK.replace('- [!] Q1', '- [x] Q1')
  times['/w/goal/PROGRESS.md'] = 200
  await clock.advance(3100)
  expect(await seen(ui)).toContain('내 차례 1')
  files['/w/goal/PLAN.md'] = DONE_PLAN
  files['/w/goal/PROGRESS.md'] = ''
  files['/w/goal/VALIDATION.md'] = '## 사람 확인 항목\n- [!] H1: 화면을 본다\n'
  await clock.advance(3100)
  expect(await seen(ui)).toContain('직접 봐 주시면 좋은 것이 한 가지 있습니다')
  files['/w/goal/VALIDATION.md'] = '## 사람 확인 항목\n- [x] H1: 화면을 본다\n'
  times['/w/goal/VALIDATION.md'] = 300
  await clock.advance(3100)
  expect(await seen(ui)).toContain('더 하실 일은 없습니다')
})

test('/clear나 /resume으로 보드 상태가 비면 같은 골의 보드를 다시 연다. 닫아 두었으면 요약 줄은 내려 둔다', async ($, on) => {
  const files: Record<string, string> = { ...ASK }
  mockEngine(on, files, 100, false)
  base(on)
  on('ui.close', () => ({ value: undefined }))
  let lost = false // 다음에 보드를 읽을 때 한 번, 비어 있다고 답한다
  on('state.get', ($: any, e: any, next: any) => { if (!lost || e.key !== 'board') return next(e); lost = false; return { value: { value: null, version: 0 } } })
  const clock = mock.clock(on, { now: 1 })
  on('session.start', ($: any, e: any) => e)
  await $.session.start(START)
  const ui: any = await $.ui.mount(pane('terminal', 80)), band: any = await $.ui.mount({ ...BAND, surface: 'terminal' } as any)
  files['/w/goal/PROGRESS.md'] = PROGRESS_ASK.replace('- [!] Q1', '- [x] Q1') // 크기와 시각이 그대로라 평소에는 다시 읽지 않는다
  await clock.advance(3100)
  expect(await seen(ui)).toContain('내 차례 2')
  lost = true
  await clock.advance(3100)
  expect(await seen(ui)).toContain('내 차례 1')
  expect(await seen(band)).toContain('내 차례 1')
  await ui.press({ key: 'close' })
  lost = true
  await clock.advance(3100)
  expect(await seen(band)).not.toContain('내 차례')
})

test('작업판에서 닫고 다시 열면 한눈에부터 보인다', async ($, on) => {
  mockEngine(on, ASK)
  on('ui.close', () => ({ value: undefined }))
  await $.command.run(RUN)
  const ui: any = await $.ui.mount(pane('terminal', 90))
  await ui.press({ key: 'work' })
  expect(await seen(ui)).toContain('마일스톤별 보기')
  await ui.press({ key: 'close' })
  await $.command.run(RUN)
  expect(await seen(ui)).toContain('어디까지 왔나')
})

test('기록이 한동안 그대로이고 이 세션도 쉬고 있으면 이어서 하려면 무엇을 적으면 되는지 알린다', async ($, on) => {
  const files: Record<string, string> = { ...NEW, '/w/goal/PLAN.md': PLAN_NEW.replace('- [!]', '- [ ]') }
  mockEngine(on, files, 1, false)
  const clock = mock.clock(on, { now: 1 })
  on('session.start', ($: any, e: any) => e)
  on('turn.start', ($: any, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', ($: any, e: any) => ({ text: e.answer }))
  await $.session.start(START)
  const ui: any = await $.ui.mount(pane('terminal', 80))
  expect(await seen(ui)).not.toContain('이어서 해 줘')
  await clock.advance(11 * 60_000)
  expect(await seen(ui)).toContain('이어서 해 줘')
  const end = await turn($, 'work', '이어서 해 줘')
  expect(await seen(ui)).not.toContain('이어서 해 줘')
  await end()
  expect(await seen(ui)).toContain('이어서 해 줘')
})

test('세션 시작: PLAYMAKER_AUTO_OPEN=0이면 열지 않고 band도 내려 둔다, /playmaker는 그대로 연다', async ($, on) => {
  const opened = mockEngine(on, { '/w/goal/PLAN.md': PLAN_NEW, '/w/goal/PROGRESS.md': PROGRESS_NEW }, 100)
  on('env.get', ($: any, e: any) => ({ value: e.name === 'PLAYMAKER_AUTO_OPEN' ? '0' : undefined }))
  on('command.register', () => ({ value: undefined }))
  on('clock.every', () => ({ value: { cancel() {} } }))
  on('session.start', ($: any, e: any) => e)
  on('ui.render', { component: 'AbovePrompt' }, ($: any, e: any) => { const { Text } = $.ui.resolve(e); return <Text>engine-base</Text> })
  await $.session.start(START)
  expect(opened.length).toBe(0)
  const band: any = await $.ui.mount({ plugin: 'playmaker', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 3, bodyColumns: 80 } as any })
  expect(await band.find({ type: 'Text', text: /골 \d단계/ })).toBeUndefined()
  await $.command.run(RUN)
  expect(opened).toEqual(['playmaker'])
})

test('세션 시작: PLAYMAKER_AUTO_OPEN이 0이 아니면(1) 기존처럼 열린다', async ($, on) => {
  const opened = mockEngine(on, { '/w/goal/PLAN.md': PLAN_NEW, '/w/goal/PROGRESS.md': PROGRESS_NEW }, 100)
  on('env.get', ($: any, e: any) => ({ value: e.name === 'PLAYMAKER_AUTO_OPEN' ? '1' : undefined }))
  on('command.register', () => ({ value: undefined }))
  on('clock.every', () => ({ value: { cancel() {} } }))
  on('session.start', ($: any, e: any) => e)
  await $.session.start(START)
  expect(opened.length).toBe(1)
})
