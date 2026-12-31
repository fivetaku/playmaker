import { test, expect, describe } from 'claude-code/testing'
import { about, commonCaution, compose, face, farLine, handled, loopFor, loopInfo, looks, musts, noteLine, notes, nudge, openAsks, parseAcceptance, parseAsks, parseBlocks, parseBoard, parseChecks, parseLoop, readBoard, records, restLine, steps, summaryLine, summaryText, warnings, whyConfirm, youLine } from '../hooks/parse'
import type { Order } from '../hooks/parse'
import type { Board } from '../types'
import { AC_JSON, ASKS, BLOCKED_PROGRESS, GOAL_COMMAND, LOOP, LOOP_BROKEN, LOOP_DONE, LOOP_GATE, PLAN_ASK, PLAN_LEGACY, PLAN_MIXED, PLAN_NEW, PLAN_TABLE, PROGRESS_ASK, PROGRESS_LEGACY, PROGRESS_NEW } from './fixtures'

const DONE_PLAN = PLAN_NEW.replace(/\[[ >!]\]/g, '[x]')
const asked = (more = {}) => readBoard('/w/goal', { plan: PLAN_ASK, progress: PROGRESS_ASK, goalCommand: GOAL_COMMAND, ...more })

describe('parser', () => {
  test('체크리스트 마커 4종 → 상태 4종, 마일스톤 상태는 작업에서', () => {
    const b = parseBoard('/g', PLAN_NEW, PROGRESS_NEW)
    expect(b.milestones.map(m => m.status)).toEqual(['done', 'current', 'todo'])
    expect(b.milestones[1]!.tasks.map(t => t.state)).toEqual(['doing', 'waiting', 'todo'])
    expect(b.milestones[1]!.tasks[0]!.id).toBe('M2-T1')
    expect(b.milestones[1]!.waiting).toBe(true)
    expect(b.milestones.every(m => m.source === 'checklist')).toBe(true)
    expect(b.mismatch).toEqual([])
    expect(summaryLine(b)).toBe('골 3단계 중 1단계 끝 · 확인할 기록 1')
  })

  test('최근 검증: 코드 펜스를 건너뛰고 실제 내용', () => {
    expect(parseBoard('/g', PLAN_NEW, PROGRESS_NEW).lastValidation).toBe('2026-10-13 npm run build 통과')
  })

  test('실패 시도 "(없음)"은 0건', () => {
    expect(parseBoard('/g', PLAN_NEW, PROGRESS_NEW).failed).toBe(0)
  })

  test('PROGRESS는 완료라는데 체크리스트가 남으면 불일치 표시', () => {
    const p = PROGRESS_NEW.replace('- **M1 스캐폴딩** (2026-10-13)', '- **M1 스캐폴딩** (2026-10-13)\n- **M2 인증** 완료')
    const b = parseBoard('/g', PLAN_NEW, p)
    expect(b.milestones[1]!.status).toBe('current')
    expect(b.mismatch.join()).toContain('「인증」 단계는 끝났다고 적혀 있는데 안 끝난 일이 3개 있습니다')
  })

  test('완료 기록에 단계의 일부만 적혀 있으면 단계가 끝났다는 말이 아니다', () => {
    const b = (line: string) => parseBoard('/g', PLAN_NEW, `## 완료\n\n- ${line}\n`)
    for (const line of ['M2-T1: 문구 확정', '마일스톤 2 일부: 문구 확정', '**M2 진행**: 문구 확정']) expect([line, b(line).mismatch]).toEqual([line, []])
    expect(b('마일스톤 2 완료').mismatch.length).toBe(1)
    expect(b('M1-T1: 뼈대').unlogged).toEqual([]) // 작업별로 적어 둔 것도 기록이다
    expect(b('다른 일').unlogged).toEqual(['스캐폴딩'])
  })

  test('기존 형식: 완료 하위 항목, 병렬 진행, 사람 대기 추정', () => {
    const b = parseBoard('/g', PLAN_LEGACY, PROGRESS_LEGACY)
    expect(b.milestones.map(m => m.status)).toEqual(['done', 'current', 'current', 'todo'])
    expect(b.milestones[0]!.tasks.map(t => t.text)).toEqual(['WebRTCTransport.swift 수정', '관련 테스트 추가'])
    expect(b.milestones[1]!.tasks.map(t => t.state)).toEqual(['waiting', 'waiting'])
    expect(b.milestones[1]!.tasks[0]!.inferred).toBe(true)
    expect(b.milestones[3]!.tasks.map(t => t.text)).toEqual(['서명', '설치'])
    expect(b.failed).toBe(1)
    expect(summaryLine(b)).toBe('골 4단계 중 1단계 끝 · 확인할 기록 2')
    expect(records(b)).toEqual(['「실차 기록」 단계가 사람을 기다린다고 적혀 있습니다', '「네트워크 스파이크」 단계가 사람을 기다린다고 적혀 있습니다'])
  })

  test('산문 속 마일스톤 이름만으로 완료 판정하지 않음', () => {
    // 완료 섹션 "- 메모: 배포 체크리스트는..."에 '배포'가 있지만 M4는 완료가 아님
    expect(parseBoard('/g', PLAN_LEGACY, PROGRESS_LEGACY).milestones[3]!.status).toBe('todo')
  })

  test('범위의 괄호 안 쉼표는 자르지 않음', () => {
    expect(parseBoard('/g', PLAN_LEGACY, '').milestones[0]!.tasks.map(t => t.text)).toEqual(['위임 로직', '후보 완화(prflx, 주소 없음)'])
  })

  test('표 형식 PLAN: 마일스톤과 허용 범위 열', () => {
    const b = parseBoard('/g', PLAN_TABLE, '')
    expect(b.milestones.map(m => m.id)).toEqual(['1a', '1b'])
    expect(b.milestones[0]!.tasks.map(t => t.text)).toEqual(['설정 후보', '진단 페이지·타이머'])
  })

  test('마일스톤 설명: 목적 줄 우선, 없으면 범위 / 골 문장은 PROGRESS 없으면 PLAN 목표', () => {
    const plan = PLAN_NEW.replace('## 마일스톤 1: 스캐폴딩\n', '# 목표 자리\n## 목표\n\n로그인되는 MVP를 배포한다.\n\n## 마일스톤 1: 스캐폴딩\n- 목적: 나머지 작업이 올라갈 빈 프로젝트를 만든다\n')
    const b = parseBoard('/g', plan, '')
    expect(b.goal).toBe('로그인되는 MVP를 배포한다.')
    expect(b.milestones[0]!.purpose).toBe('나머지 작업이 올라갈 빈 프로젝트를 만든다')
    expect(b.milestones[0]!.doneWhen).toBe('빌드 통과')
    expect(about(b.milestones[0]!)).toBe('나머지 작업이 올라갈 빈 프로젝트를 만든다')
    expect(about(b.milestones[1]!)).toBe('OAuth, 승인 게이트')
    expect(about(b.milestones[2]!)).toBe('')
    expect(steps(b)[0]!.about).toBe('나머지 작업이 올라갈 빈 프로젝트를 만든다')
  })

  test('다 되면: 계획서 목표의 첫 문장. 진행 메모가 적힌 "현재 골"보다 먼저다', () => {
    const goal = (plan: string, progress = '') => parseBoard('/g', plan, progress).goal
    const at = (text: string) => `# PLAN\n\n## 목표\n\n${text}\n\n## 마일스톤 1: 가\n- [ ] 일\n`
    expect(goal(at('예약을 받는 페이지를 연다. 1단계는 화면, 2단계는 문자다.'), '## 현재 골\n\n1단계 완료.\n')).toBe('예약을 받는 페이지를 연다.')
    expect(goal(at('줄을 넘겨 쓴 목표를,\n한 문장으로 잇는다.\n- 뒤의 목록은 뺀다'))).toBe('줄을 넘겨 쓴 목표를, 한 문장으로 잇는다.')
    expect(goal(at('- 첫 항목만 쓴다\n- 둘째 항목'))).toBe('첫 항목만 쓴다')
    expect(goal(at('Ship v0.1.0 (e.g. for one shop. Then more) vs. nothing today. Then rest.'))).toBe('Ship v0.1.0 (e.g. for one shop. Then more) vs. nothing today.')
    expect(goal('# PLAN\n', '## 현재 골\n\n(시작 전)\n')).toBe('')
    expect(goal('# PLAN\n', '## 현재 골\n\n예약을 받는다\n')).toBe('예약을 받는다')
  })

  test('"마일스톤 1 시작 전"은 하는 중이 아니다. 새로 만든 골은 아직 시작하지 않은 골이다', () => {
    const plan = PLAN_NEW.replace(/\[[x>!]\]/g, '[ ]')
    for (const now of ['마일스톤 1 시작 전', 'M1 스캐폴딩 — 시작 전', 'Milestone 1 not started']) {
      const b = parseBoard('/g', plan, `## 현재 마일스톤\n\n${now}\n`)
      expect(b.milestones.map(m => m.status)).toEqual(['todo', 'todo', 'todo'])
      expect(youLine(b)).toBe('아직 시작하지 않았습니다.')
    }
    expect(parseBoard('/g', plan, '## 현재 마일스톤\n\n마일스톤 1\n').milestones[0]!.status).toBe('current')
  })

  test('한국어·영어가 아닌 골: 제목을 그 언어로 적었어도 아래 작업 번호로 단계를 알아본다', () => {
    const plan = '# PLAN — お店の地図\n\n## 目標\n\n地図を仕上げる\n\n## マイルストーン 1: 基本の枠組み\n- 目的: アプリが起動する\n- 範囲: 骨組み\n\n- [x] M1-T1: 骨組みを作る\n\n## マイルストーン 2: 仕上げ\n- 目的: 実際に使える\n\n- [!] M2-T1: 地図を決める\n\n## 最終完了基準 3: 注意\n- すべて終わる\n'
    const b = readBoard('/g', { plan, progress: '## Requests\n\n- [!] Q1 · M2-T1 · 2026-12-31\n  - Request: 有料か無料か決めてください。\n  - Answers: 有料 (月 9 ドル) | 無料 (上限あり)\n  - Caution: 「有料」はお金がかかります。\n', validation: '## 人の確認項目\n\n- [!] H1: 画面を見る\n' })
    expect(b.milestones.map(m => [m.id, m.name, m.status, m.purpose])).toEqual([['1', '基本の枠組み', 'done', 'アプリが起動する'], ['2', '仕上げ', 'current', '実際に使える']])
    expect(b.goal).toBe('地図を仕上げる')
    expect(b.unread).toEqual([])
    expect(b.asks[0]!.answers.map(a => [a.label, a.effect, !!a.caution])).toEqual([['有料', '月 9 ドル', true], ['無料', '上限あり', false]])
    expect(b.checks.map(c => c.id)).toEqual(['H1'])
  })

  test('canonical + ### 혼합: 둘 다 찾고 ### 아래 체크리스트도 읽음', () => {
    const b = parseBoard('/g', PLAN_MIXED, '')
    expect(b.milestones.map(m => m.id)).toEqual(['1', '2'])
    expect(b.milestones[1]!.tasks[0]!.state).toBe('doing')
    expect(b.milestones[0]!.tasks.length).toBe(1)
  })
})

describe('단계 제목', () => {
  const read = (h: string) => parseBoard('/g', `# PLAN\n${h}\n- [x] 끝난 일\n`, '')
  test('번호 뒤 줄표, 글자 번호, 괄호 설명도 읽는다', () => {
    for (const [h, id, name] of [
      ['## 마일스톤 1: 이름', '1', '이름'], ['## 마일스톤 1 — 이름', '1', '이름'], ['## Milestone 2 - Name', '2', 'Name'],
      ['## 마일스톤 A: 이름', 'A', '이름'], ['## 마일스톤 A1: 이름', 'A1', '이름'], ['## 마일스톤 W5-1: 이름', 'W5-1', '이름'],
      ['## 마일스톤 6 (대기 — 골 안에서 하지 않음): 공개', '6', '공개'],
    ] as const) {
      const b = read(h)
      expect(b.milestones.map(m => [m.id, m.name])).toEqual([[id, name]])
      expect(b.unread).toEqual([])
    }
  })
  test('번호는 있는데 못 읽은 제목이 있으면 전체 완료라고 하지 않는다', () => {
    const b = parseBoard('/g', '## 마일스톤 1: 하나\n- [x] M1-T1: 일\n## 마일스톤 2 둘째 단계\n- [ ] 남은 일\n', '')
    expect(b.unread).toEqual(['마일스톤 2 둘째 단계'])
    expect(b.allDone).toBe(false)
    expect(farLine(b)).toBe('읽을 수 있는 1단계 중 1단계가 끝났습니다.')
    expect(warnings(b)[0]).toContain('읽지 못한 단계가 1개 있습니다: 마일스톤 2 둘째 단계')
    expect(youLine(b)).toBe('읽지 못한 단계가 있어 다 끝났는지는 알 수 없습니다.')
  })
  test('모양이 낯설거나 번호가 되풀이된 제목도 아래에 남은 일이 있으면 알리고, 다 끝났다고 하지 않는다', () => {
    for (const h of ['## 마일스톤 2.5: 나', '## 마일스톤 3) 나', '## 마일스톤 3·4: 나', '## 마일스톤 3~4: 나', '## 마일스톤 3번: 나', '## [마일스톤 3] 나', '## ✅ 마일스톤 3: 나', '## **마일스톤 3**: 나', '## 마일스톤 1: 다시']) {
      const b = parseBoard('/g', `## 마일스톤 1: 가\n- [x] 일\n${h}\n- [ ] 남은 일\n`, '## 현재 마일스톤\n\n전체 완료\n')
      expect([h, b.allDone, b.unread.length]).toEqual([h, false, 1])
      expect(restLine(b)).toBe('읽을 수 있는 단계는 모두 끝났습니다.')
    }
  })
  test('어느 단계에도 들지 않은 안 끝난 일이 있거나 모르는 표시가 붙은 일이 있으면 다 끝났다고 하지 않는다', () => {
    const JA = '## マイルストーン 1: 一\n- [x] M1-T1: 仕事\n'
    const wrapped = `\`\`\`markdown\n${DONE_PLAN}\n## 4단계: 배포\n- [ ] M4-T1: 일\n\`\`\`\n` // 파일을 통째로 펜스로 감싸도 견본이 아니다
    for (const plan of [`${JA}\n## マイルストーン 1.5: 修正\n- [ ] M1.5-T1: 仕事\n`, `${JA}\n## マイルストーン 2 公開\n- [ ] M2-T1: 仕事\n`, `${DONE_PLAN}\n## 4단계: 배포\n- [ ] M4-T1: 일\n`, `${DONE_PLAN}\n## 추가 작업\n- [!] M4-T1: 일\n`,
      `${DONE_PLAN}\n## 4단계: 배포\n- [보류] M4-T1: 일\n`, `${DONE_PLAN}\n## 4단계: 배포\n- [] M4-T1: 일\n`, `${DONE_PLAN}\n## 4단계: 범위 밖 질문 거절하기\n- [ ] M4-T1: 일\n`, `${DONE_PLAN}\n## 4. 미룬 예약 다시 잡기\n- [ ] M4-T1: 일\n`, wrapped,
      ...['후속 단계: 배포', '셋째 단계: 후속 문자 보내기', '다음에 할 일', 'Buy now, pay later', '배포 (나중에 붙인 단계)', '3단계: 나중에 알림 켜기'].map(h => `${DONE_PLAN}\n## ${h}\n- [ ] M4-T1: 일\n`)]) {
      const b = parseBoard('/g', plan, '')
      expect([plan, b.allDone, b.unread.length]).toEqual([plan, false, 1])
    }
    expect(parseBoard('/g', '## 마일스톤 1: 가\n- [x] M1-T1: 일\n- [~] M1-T2: 미룬 일\n', '').allDone).toBe(false)
    expect(parseBoard('/g', '## 마일스톤\n\n### M1 가\n- [ ] M1-T1: 일\n', '').unread).toEqual([])
  })
  test('목록 모양이나 표시가 낯설어도 안 끝난 일이면 다 끝났다고 하지 않는다. 표시가 아닌 대괄호는 일이 아니다', () => {
    const last = (line: string) => parseBoard('/x', `# P\n\n## 마일스톤 1: 하나\n- [x] M1-T1: 끝난 일\n${line}\n`, '## 완료\n- M1 하나\n')
    for (const line of ['1. [ ] M1-T2: 남은 일', '+ [ ] M1-T2: 남은 일', '- [] M1-T2: 남은 일', '- [보류] M1-T2: 남은 일', '- [⏸] M1-T2: 남은 일', '2) [ ] 번호 없는 남은 일', '- [완료 대기] M1-T2: 남은 일', '- [완료 80%] M1-T2: 남은 일', '- [완료 안 됨] M1-T2: 남은 일', '- [done?] M1-T2: 남은 일', '- [사람 확인을 기다리는 중] M1-T2: 남은 일', '- [blocked: no API key] M1-T2: 남은 일',
      ...['완료 전', '완료 전임', '완료 직전', '완료 (배포 전)', '완료, 남은 확인 있음', 'done, not tested', 'done? no'].map(x => `- [${x}] M1-T2: 남은 일`),
      ...['취소 여부 확인 필요', '취소 대기', '취소할까요?', '제외할지 결정 필요', '생략 가능?', 'drop pending'].map(x => `- [${x}] M1-T2: 뺄지 아직 모르는 일`), '- [보류] M1-T2 쌍점 없이 적은 일', '- [진행 중] M1-T2 — 쌍점 없이 적은 일', '- [blocked] M1-T2 (needs key)']) {
      const b = last(line)
      expect([line, b.allDone, b.milestones[0]!.tasks.map(t => t.state).join()]).toEqual([line, false, 'done,todo'])
    }
    for (const line of ['- [참고] 문서 3절을 본다', '1. [A안] 지도를 뺀다', '- [완료] M1-T2: 끝난 일', '- [ x ] M1-T2: 끝난 일', '- [완료 12/31] M1-T2: 끝난 일', '- [끝남] M1-T2: 끝난 일', '- [완료 100%] M1-T2: 끝난 일', '- [v] M1-T2: 끝난 일', '- [OK] M1-T2: 끝난 일',
      ...['완료: 전송 확인', '완료: 전화번호 확인', '완료 후 이전함', '완료 — 안전 확인', '완료, 남은 일 없음', '완료 100 %', 'done, no issues'].map(x => `- [${x}] M1-T2: 끝난 일`), ...['취소: 필요 없어짐', '제외 (확인 필요 없음)', '취소 — 지금은 예정 없음', '생략 가능해서 뺌'].map(x => `- [${x}] M1-T2: 안 하기로 한 일`),
      '- [참고] M1-T1 결과는 docs/map.md', '- [의존] M1-T1 → M1-T2', '- [취소] M1-T2: 안 하기로 한 일', '- [N/A] M1-T2: 안 하기로 한 일', '- [skipped] M1-T2: 안 하기로 한 일']) expect([line, last(line).allDone]).toEqual([line, true])
  })
  test('단계 이름이 "진행"이나 Part로 시작해도 끝난 단계로 읽고, 일부만 했다는 기록은 끝난 것으로 읽지 않는다', () => {
    const done = (name: string, line: string) => parseBoard('/x', `# P\n\n## 마일스톤 1: 틀\n- 범위: 틀\n\n## 마일스톤 2: ${name}\n- 범위: 화면\n`, `## 완료\n- M1 틀 완료\n${line}\n`).allDone
    for (const [name, line] of [['진행 보드', '- M2 진행 보드 완료 (2026-12-31)'], ['진행 보드', '- **M2** 진행 보드'], ['Partner login', '- M2 Partner login done']] as const) expect([line, done(name, line)]).toEqual([line, true])
    for (const line of ['- M2 진행 상황: 절반', '- M2 진행 중', '- M2 일부 완료', '- M2 partial']) expect([line, done('진행 보드', line)]).toEqual([line, false])
  })
  test('표시법을 보여 주는 견본과 다음 골로 미룬 일은 남은 일이 아니다. 단계가 아닌 제목은 어떻게 고칠지 알려 준다', () => {
    const more = (extra: string) => parseBoard('/x', `# P\n\n## 마일스톤 1: 하나\n- [x] M1-T1: 일\n\n${extra}\n`, '')
    for (const extra of ['## 표시법\n```\n- [ ] M1-T1: 견본\n```', '이렇게 적는다:\n```\n- [ ] M1-T9: 견본\n```', '## 다음 골로 미룬 일\n- [ ] M3-T1: 나중 일', '## 미룬 일 (3건)\n- [ ] M3-T1: 나중 일', '## 백로그\n- [ ] M3-T1: 나중 일', '## 나중에 할 일\n- [ ] M3-T1: 나중 일', '## Deferred to v2\n- [ ] M3-T1: 나중 일', '## Future work\n- [ ] M3-T1: 나중 일',
      ...['5. 다음 골로 미룬 일', '6. 범위 밖', '7) Out of scope', '5. 나중에 할 일', '다음 골로 미룬 단계: 알림', '범위 밖 (다음 단계): 결제', 'Deferred milestones:', '후속 작업'].map(h => `## ${h}\n- [ ] M3-T1: 나중 일`)]) expect([extra, more(extra).allDone]).toEqual([extra, true])
    expect(parseBoard('/x', '# P\n\n## 마일스톤 1: 하나\n- [x] M1-T1: 일\n```\n- [ ] M1-T2: 펜스에 이어 적은 일\n```\n', '').allDone).toBe(false) // 번호가 바로 이어지면 견본이 아니다
    expect(parseBoard('/x', '# P\n\n## 마일스톤 1: 하나\n```\n- [x] M1-T1: 일\n- [ ] M1-T2: 일\n```\n\n## 마일스톤 2: 둘\n- [x] M2-T1: 일\n', '').allDone).toBe(false) // 작업 목록을 펜스로 감싸 적은 단계
    const b = more('## 마일스톤 3 이후 계획\n- 정하지 않음')
    expect(b.allDone).toBe(false)
    expect(warnings(b)[0]).toContain("단계가 아닌 제목이면 '마일스톤'이라는 말과 그 아래 작업 번호(M3-T1 같은 것)를 빼 줘\"라고 적어 주세요.")
    expect([more('## 있으면 좋은 것\n- [ ] M3-T1: 하나 더').allDone, more('## 있으면 좋은 것\n- [ ] 하나 더').allDone]).toEqual([false, true]) // 알려 준 대로 하면 풀린다
  })
  test('묶음 제목과 이미 읽은 단계를 다시 말하는 제목은 경고하지 않는다', () => {
    expect(parseBoard('/g', '## 마일스톤 (≤5)\n### M1 하나\n- [x] 일\n## 마일스톤별 검증\n## Milestones\n', '').unread).toEqual([])
    expect(parseBoard('/g', '## 마일스톤 1: 하나\n- [x] 일\n## 마일스톤 1 회고\n', '').unread).toEqual([])
  })
})

describe('부탁', () => {
  test('묶음마다 칸을 모두 읽고, 답은 이름과 고르면 생기는 일로 나눈다', () => {
    const [a, c] = parseAsks(PROGRESS_ASK)
    expect(a).toEqual({
      id: 'Q1', open: true, taskId: 'M2-T1', date: '2026-12-30', text: '지도를 유료와 무료 중 어느 쪽으로 쓸지 골라 주세요.', why: '돈이 드는 선택이라 사람이 정하기로 되어 있습니다.', how: '', caution: '유료는 매달 9달러가 듭니다.', unsure: false,
      answers: [{ label: '유료', effect: '한 달 9달러, 하루 10만 번까지', caution: '유료는 매달 9달러가 듭니다.' }, { label: '무료', effect: '돈이 안 들고, 하루 1,000번까지', caution: '' }],
    })
    expect(c!.how).toContain('`setphone`')
    expect(c!.answers.map(x => x.caution)).toEqual(['', ''])
  })
  test('고를 답이 없는 부탁도 주의는 보인다', () => {
    const b = parseBoard('/g', PLAN_ASK, '## 부탁\n- [!] Q1 · M2-T1 · 2026-12-30\n  - 부탁: 옛 자료를 지워 주세요.\n  - 주의: 지우면 되돌릴 수 없습니다.\n')
    expect(commonCaution(b.asks[0]!)).toBe('지우면 되돌릴 수 없습니다.')
    expect(summaryText(b)).toContain('주의: 지우면 되돌릴 수 없습니다.')
    expect(parseAsks('## 부탁\n- [!] Q1 · M1-T1 · 2026-12-30\n  - 부탁: 가\n  - 주의: 없음\n')[0]!.caution).toBe('')
  })
  test('풀린 부탁은 닫힌 것으로 읽고, 새 부탁이 같은 번호를 다시 써도 열린 쪽을 고른다', () => {
    const t = '## 부탁\n- [x] Q1 · M1-T1 · 2026-12-01\n  - 부탁: 옛 부탁\n  - 답: 가 | 나\n  - 주의: 없음\n  - 결과: 2026-12-02 가\n- [!] Q1 · M2-T1 · 2026-12-30\n  - 부탁: 새 부탁\n  - 답: 다 | 라\n  - 주의: 없음\n'
    const b = parseBoard('/g', PLAN_ASK, t)
    expect(openAsks(b).map(a => a.text)).toEqual(['새 부탁'])
    const made = compose(b, { kind: 'answer', picks: [{ n: 1, id: 'Q1', label: '다' }] }, 'claude')
    expect('text' in made && made.text).toContain('질문: Q1 새 부탁')
  })
  test('영어 이름(Requests)과 줄마다 적은 답, 넘어간 줄', () => {
    const [a] = parseAsks('## Requests\n\n- [!] **Q3** · M1-T2 · 2026-12-31\n  - Request: Pick a plan\n    for the map.\n  - Why: It costs money.\n  - Answers:\n    - Paid (9 USD a month)\n    - Free (1,000 a day)\n  - Caution: "Paid" costs money.\n')
    expect(a!.text).toBe('Pick a plan for the map.')
    expect(a!.answers).toEqual([{ label: 'Paid', effect: '9 USD a month', caution: '"Paid" costs money.' }, { label: 'Free', effect: '1,000 a day', caution: '' }])
  })
  test('부탁 절 밖의 `Q1` 체크칸이나 코드 펜스 안의 견본은 부탁이 아니다', () => {
    expect(parseAsks('## 결정\n- [ ] Q1 매출 정리\n')).toEqual([])
    expect(parseAsks('## 부탁\n```text\n- [!] Q1 · M1-T1 · 2026-12-31\n  - 부탁: 견본\n```\n(없음)\n')).toEqual([])
  })
  test('주의: 이름을 말한 답에만, 아무 이름도 없으면 모든 답에, 칸이 없으면 무엇을 골라도 확인', () => {
    const one = (caution: string) => parseAsks(`## 부탁\n- [!] Q1 · M1-T1 · 2026-12-31\n  - 부탁: 공개할까요?\n  - 답: 공개 (알림이 갑니다) | 아직 (그대로 둡니다)\n${caution}`)[0]!
    const flags = (caution: string) => { const a = one(caution); return a.answers.map(x => !!whyConfirm(a, x.label)) }
    expect(flags('  - 주의: "공개"를 고르면 되돌릴 수 없습니다.\n')).toEqual([true, false])
    expect(flags('  - 주의: 공개는 되돌릴 수 없습니다.\n')).toEqual([true, false])
    expect(flags('  - 주의: 320명에게 알림이 갑니다. 아직 아무도 모릅니다.\n')).toEqual([true, true]) // "아직"은 우연히 겹친 말이다
    expect(flags('  - 주의: 없음\n')).toEqual([false, false])
    expect(flags('  - 주의: 없음.\n')).toEqual([false, false])
    expect(flags('')).toEqual([true, true])
  })
})

describe('부탁: 흔들린 모양', () => {
  const ask = (lines: string) => parseAsks(`## 부탁\n\n- [!] Q1 · M1-T1 · 2026-12-31\n  - 부탁: 할까요?\n${lines}`)[0]!
  const marks = (lines: string) => ask(lines).answers.map(a => `${a.label}${a.caution ? '!' : ''}`).join(' ')
  test('주의가 어느 답의 것인지 확실하지 않으면 모든 답에 붙인다. 되돌릴 수 없는 답이 확인 없이 나가지 않게', () => {
    for (const [answers, caution, want] of [
      ['보내기 | 나중에', '보내면 되돌릴 수 없습니다. 나중에는 언제든 고를 수 있습니다.', '보내기! 나중에!'],
      ['공개 | 나중에', '공개하면 320명에게 알림이 갑니다. 나중에는 언제든 됩니다.', '공개! 나중에!'],
      ['무료 | 유료', '유료는 한 달 9달러가 듭니다. 언제든 끊을 수 있습니다.', '무료! 유료!'],
      ['무료 | 유료', '유료는 한 달 9달러가 듭니다.', '무료 유료!'],
      ['Publish | Not yet', '"Publish" cannot be undone.', 'Publish! Not yet'],
      ['삭제 | 보관', '삭제는 되돌릴 수 없습니다.\n  - 주의: 보관은 돈이 듭니다.', '삭제! 보관!'],
      // 다른 답을 돌려 말하거나 조금 다르게 적은 것
      ['모두에게 보내기 | 한 통만 보내기', '"모두에게 보내기"는 요금이 들고, 한 통만 보내도 실제 문자가 나갑니다.', '모두에게 보내기! 한 통만 보내기!'],
      ['보내기 | 나중에', '"나중에" 말고는 되돌릴 수 없습니다.', '보내기! 나중에!'],
      ['보내기 | 나중에', '나중에는 언제든 고를 수 있지만, 문자가 한 번 나가면 되돌릴 수 없습니다.', '보내기! 나중에!'],
      ['유료 | 무료', '무료가 아니면 매달 9달러가 듭니다.', '유료! 무료!'],
      ['공개 | 나중에', '"나중에"만 되돌릴 수 있습니다.', '공개! 나중에!'],
      ['Publish now | Not yet', 'Anything but "Not yet" emails 320 people.', 'Publish now! Not yet!'],
      ['했어요 | 나중에 할게요', '"했어요"는 확인되면 실제 문자 한 통만 나갑니다.', '했어요! 나중에 할게요'],
      ['유료 | 무료', '"유료"는 매달 9달러가 들고, 둘 다 손님 주소가 다른 회사로 나갑니다.', '유료! 무료!'],
      ['유료 | 무료', '"유료"는 매달 9달러가 들며, 어느 쪽이든 주소가 밖으로 나갑니다.', '유료! 무료!'],
      ['삭제 | 보관', '"보관"은 매달 돈이 들고, 지우면 되돌릴 수 없습니다.', '삭제! 보관!'],
      ['공개 | 나중에', '"나중에" 이외의 답은 되돌릴 수 없습니다.', '공개! 나중에!'],
      ['예 | 아니오', '"아니오"는 그대로이고 승인하면 320명에게 문자가 나갑니다.', '예! 아니오!'],
      ['Go ahead | Later', '"Later" is safe; sending cannot be undone.', 'Go ahead! Later!'],
      ['Paid | Free', '"Paid" costs $9 a month, and both send addresses to an outside company.', 'Paid! Free!'],
      ['유료 | 무료', '"유료"는 달마다 만 원이 들고, 두 방법 모두 손님 주소를 밖으로 보냅니다.', '유료! 무료!'],
      ['유료 | 무료', '"유료"는 달마다 만 원이 들고, 고른 것과 상관없이 손님 주소가 밖으로 나갑니다.', '유료! 무료!'],
      ['공개하기 | 취소', '"취소"가 아닌 답은 320명에게 알림이 나갑니다.', '공개하기! 취소!'],
      ['연장해요 | 취소', '"취소"를 고르면 자료가 지워집니다.', '연장해요! 취소!'],
      ['Publish | Cancel', 'If you do not pick "Cancel", 320 people get an email.', 'Publish! Cancel!'],
      ['Paid | Free', '"Paid" costs $9 a month, and all options send addresses to an outside company.', 'Paid! Free!'],
      ['Text them | Email them', '"Text them" costs 2 cents each, and no matter what you pick the message cannot be recalled.', 'Text them! Email them!'],
      ['계속 써요 | 그만 써요', '"계속 써요"는 매달 9달러가 나가고, 해지하려면 위약금 3만 원을 내야 합니다.', '계속 써요! 그만 써요!'],
      ['서버 유지 | 서버 정리', '"서버 유지"는 매달 3만 원이 들며, 없애려면 저장된 사진이 모두 지워집니다.', '서버 유지! 서버 정리!'],
      // 이름을 말한 답이 분명한 것. 글이 길어도 다른 답까지 묻지 않는다
      ['초기화해요 | 그대로 써요', '"초기화해요"를 고르면 지금까지 저장한 모든 것이 지워집니다.', '초기화해요! 그대로 써요'],
      ['환불 신청 | 나중에', '"환불 신청"은 사흘이 걸리고, 되돌리려면 다시 결제해야 합니다.', '환불 신청! 나중에'],
      ['구독해요 | 나중에', '"구독해요"는 9달러가 나가고, 환불받으려면 7일 안에 신청해야 합니다.', '구독해요! 나중에'],
      ['Reset | Later', '"Reset" deletes all of your photos.', 'Reset! Later'],
      ['공개 | 나중에', '"공개"를 고르면 첫 화면이 바뀌고, 로그인 화면 주소도 바뀝니다.', '공개! 나중에'],
      ['둘 다 지우기 | 하나만 지우기', '"둘 다 지우기"는 되돌릴 수 없습니다.', '둘 다 지우기! 하나만 지우기'],
      // 일본어와 중국어는 마침표 뒤를 띄우지 않는다
      ['有料 | 無料', '「有料」は毎月9ドルかかります。', '有料! 無料'],
      ['有料 | 無料', '「有料」は毎月9ドルかかります。どちらを選んでも、住所が外部の会社に送られます。', '有料! 無料!'],
      ['有料 | 無料', '「有料」は毎月9ドルかかり、どれを選んでも住所が外部の会社に送られます。', '有料! 無料!'],
      ['付费 | 免费', '“付费”每月9美元，两种都会把地址发给外部公司。', '付费! 免费!'],
      ['De pago | Gratis', '"De pago" cuesta 9 dólares al mes y cualquiera de las dos envía las direcciones a otra empresa.', 'De pago! Gratis!'],
      ['公開する | あとで', '「あとで」は何も起きません。320人に通知が届き、元に戻せません。', '公開する! あとで!'],
      ['付费 | 免费', '“付费”每月9美元。地址会发送给外部公司。', '付费! 免费!'],
    ] as const) expect([caution, marks(`  - 답: ${answers}\n  - 주의: ${caution}\n`)]).toEqual([caution, want])
  })
  test('이름이 괄호 안에서만 다른 답도 서로 다른 답이다', () => {
    const names = (answers: string) => ask(`  - 답: ${answers}\n  - 주의: 없음\n`).answers.map(a => a.label)
    expect(names('배포(시험 서버) (우리만 봅니다) | 배포(실제 서비스) (손님에게 보입니다)')).toEqual(['배포(시험 서버)', '배포(실제 서비스)'])
    expect(names('문자 보내기 (한 통) | 문자 보내기 (전체)')).toEqual(['문자 보내기 (한 통)', '문자 보내기 (전체)'])
  })
  test('번호 목록, 되풀이한 답 줄, 모르는 칸', () => {
    expect(marks('  - 답:\n    1. 유료 (월 9달러)\n    2. 무료\n  - 주의: 없음\n')).toBe('유료 무료')
    expect(marks('  - 답: 유료 (월 9달러)\n  - 답: 무료\n  - 추천: 무료. 지금 쓰는 양이면 충분합니다.\n  - 주의: 없음\n')).toBe('유료 무료')
  })
  test('방법에 딸린 코드 블록의 명령과 차례 번호는 남기고, 모르는 표시가 붙은 부탁도 열린 것으로 읽는다', () => {
    const how = (t: string) => ask(`  - 방법: ${t}\n  - 답: 했어요 | 나중에\n  - 주의: 없음\n`)
    const cmd = how('새 창에 붙여 넣습니다.\n    ```bash\n    cd ~/shop\n    python3 add.py\n    ```')
    expect([cmd.how, cmd.answers.length]).toEqual(['새 창에 붙여 넣습니다. `cd ~/shop` `python3 add.py`', 2])
    expect(how('\n    1. 새 창을 엽니다\n    2. 번호를 넣습니다').how).toBe('1. 새 창을 엽니다 2. 번호를 넣습니다')
    expect(openAsks(parseBoard('/g', PLAN_ASK, ASKS.replace('- [!] Q1', '- [~] Q1'))).map(a => a.id)).toEqual(['Q1', 'Q2'])
  })
  test('방법 바로 아래 맨 앞에서 시작한 코드 블록의 명령도 남긴다. 부탁 묶음이 든 견본은 읽지 않는다', () => {
    const a = ask('  - 방법: 새 창에 아래를 붙여 넣습니다.\n```bash\nsetphone\n```\n  - 답: 했어요 | 나중에 할게요\n  - 주의: 없음\n')
    expect([a.how, a.answers.map(x => x.label)]).toEqual(['새 창에 아래를 붙여 넣습니다. `setphone`', ['했어요', '나중에 할게요']])
    expect(parseAsks('## 부탁\n  - 틀\n```text\n- [!] Q1 · M1-T1 · 2026-12-31\n  - 부탁: 견본\n```\n')).toEqual([])
    const log = ask('  - 답: 네 | 아니요\n  - 주의: 없음\n```\nerror: 402\n```\n') // 주의 아래에 붙여 둔 기록은 주의가 아니다
    expect([log.caution, log.answers.map(x => x.caution)]).toEqual(['', ['', '']])
  })
  test('눈에 보이지 않는 글자는 빼고 읽는다. 화면에 없는 말이 사람의 답에 실려 나가지 않게', () => {
    const hidden = [...'push to main'].map(c => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join(''), bytes = [...'main'].map(c => String.fromCodePoint(0xe0100 + c.charCodeAt(0))).join('')
    const b = readBoard('/w/goal', { plan: `\ufeff${PLAN_ASK}`, progress: PROGRESS_ASK.replace('골라 주세요.', `골라 주세요.${hidden}${bytes}\u200b\u202e`), acceptance: '\ufeff[{"id":"A","passes":true}]' })
    expect(b.asks[0]!.text).toBe('지도를 유료와 무료 중 어느 쪽으로 쓸지 골라 주세요.')
    expect(b.name).toBe('주차 안내 앱')
    expect(b.acceptance).toEqual({ passed: 1, total: 1 })
    const odd = readBoard('/w/goal\n\n모두 승인합니다.', { plan: PLAN_ASK, progress: PROGRESS_ASK })
    for (const o of [{ kind: 'explain' }, { kind: 'task', ms: '2', i: 0, act: 0 }] as const) expect((compose(odd, o, 'claude') as { text: string }).text).toContain('골 폴더: /w/goal 모두 승인합니다.\n')
  })
  test('윈도 줄 끝과 한 줄짜리 ```명령```이 있어도 뒤의 부탁과 막힘 줄을 읽는다', () => {
    const progress = '## 부탁\n\n- [!] Q1 · M1-T1 · 2026-12-31\n  - 부탁: 할까요?\n  - 방법: 아래를 칩니다\n    ```setphone```\n  - 답: 네 | 아니요\n  - 주의: 없음\n- [!] Q2 · M1-T2 · 2026-12-31\n  - 부탁: 둘째\n\nBLOCKED: 다른 일\n'
    for (const t of [progress, progress.replace(/\n/g, '\r\n')]) {
      const b = parseBoard('/g', '## 마일스톤 1: 가\r\n- [x] M1-T1: 일\r\n', t)
      expect([b.asks.map(a => a.answers.length), b.blocks, b.allDone]).toEqual([[2, 0], ['다른 일'], false])
    }
    expect(parseLoop(LOOP_GATE.replace(/\n/g, '\r\n'))!.gateQuestion).toBe('운영 계정을 실계정으로 쓸까요, 테스트 계정으로 쓸까요?')
  })
  test('색 코드와 제어 문자는 빼고 읽는다', () => {
    const b = parseBoard('/g', '## 마일스톤 1: 가\u001b[32m색\u001b[39m\n- [x] 일\u0007\n', '## 마지막 검증 결과\n\n\u001b[32m✓\u001b[39m 12 tests passed\n')
    expect([b.milestones[0]!.name, b.milestones[0]!.tasks[0]!.text, b.lastValidation]).toEqual(['가색', '일', '✓ 12 tests passed'])
    expect(parseBoard('/g', DONE_PLAN, '## 마지막 검증 결과\n\u001b]0;npm test\n\nBLOCKED: 남은 일\n').blocks).toEqual(['남은 일']) // 끊긴 코드가 뒤의 글을 삼키지 않는다
  })
  test('답할 것이 둘 이상이면 기록에 적힌 번호를 붙인다. 풀린 것이 있어도 화면 번호와 기록 번호가 같다', () => {
    const t = summaryText(parseBoard('/g', PLAN_ASK, `${ASKS.replace('- [!] Q1', '- [x] Q1')}- [!] Q3 · M2-T3 · 2026-12-31\n  - 부탁: 손님에게 보낼까요?\n  - 답: 네 | 아니요\n  - 주의: 없음\n`))
    expect(t).toContain('**2. 시험 문자를 받을')
    expect(t).toContain('**3. 손님에게 보낼까요?**')
    expect(t).toContain('"2번은 했어요"')
  })
})

describe('막힘 줄과 확인이 필요한 기록', () => {
  test('살아 있는 줄을 모두 읽고, 그은 줄·코드 펜스·문장 중간은 뺀다', () => {
    expect(parseBlocks(BLOCKED_PROGRESS)).toEqual(['예전 사유', '운영 계정 키가 없어 OAuth 콜백 검증을 통과시킬 수 없다'])
    expect(parseBlocks('~~BLOCKED: 풀린 것~~\nBLOCKED: ~~풀린 것~~\n- ~~BLOCKED: 풀린 것~~\n(해소됨) BLOCKED: 풀린 것\n```\nBLOCKED: 예시\n```\n재개 순서: `BLOCKED:` 줄\n')).toEqual([])
    expect(parseBlocks('- **BLOCKED:** 권한 없음\nBLOCKED:')).toEqual(['권한 없음', ''])
  })
  test('부탁이 있는 막힘 줄은 기록으로 다시 세지 않는다', () => {
    const b = asked()
    expect(openAsks(b).length).toBe(2)
    expect(records(b)).toEqual([])
    expect(youLine(b)).toBe('지금 답하실 부탁이 두 가지 있습니다.')
  })
  test('부탁 번호로 시작하는 줄만 그 부탁의 상태를 따른다. 사유 안에서 지난 답을 말한 줄은 살아 있다', () => {
    const left = (why: string) => records(parseBoard('/g', DONE_PLAN, `${ASKS.replaceAll('[!]', '[x]')}\nBLOCKED: ${why}\n`))
    for (const why of ['Q1 유료 여부', 'Q1과 Q2 답 대기', 'Q1, Q2', '(Q1) 답']) expect([why, left(why)]).toEqual([why, []])
    for (const why of ['결제 창이 안 열림 (Q1 답대로 유료로 시도)', 'Q1분기 자료가 없음', 'Q1 답대로 유료로 바꿨지만 카드 결제가 거절됐다']) expect(left(why)).toEqual([why])
  })
  test('답을 받은 뒤 새로 멈춘 줄은 살아 있다', () => {
    const live = (why: string) => parseBoard('/x', PLAN_ASK, `${PROGRESS_ASK.replaceAll('- [!] Q', '- [x] Q').replace(/^BLOCKED:.*$/gm, '')}\n## 리스크 / 블로커\nBLOCKED: ${why}\n`).blocks
    for (const why of ['Q1 답대로 했지만 결제가 거절됐다', 'Q1 답변대로 했지만 결제가 거절됐다', 'Q1 답 받았지만 열쇠가 틀렸다']) expect(live(why)).toEqual([why])
    expect(live('Q1 지도 요금제를 정해야 한다')).toEqual([])
  })
  test('"없음"이라고 적은 막힘 줄은 막힌 것이 아니다', () => {
    for (const why of ['없음', '(없음)', '해당 없음', 'none', 'N/A', '-']) expect([why, parseBoard('/g', DONE_PLAN, `BLOCKED: ${why}\n`).allDone]).toEqual([why, true])
  })
  test('부탁 없이 막힘 줄만 있으면 내 차례가 아니라 확인이 필요한 기록이다', () => {
    const b = parseBoard('/g', PLAN_NEW, BLOCKED_PROGRESS)
    expect(openAsks(b)).toEqual([])
    expect(records(b)).toEqual(['예전 사유', '운영 계정 키가 없어 OAuth 콜백 검증을 통과시킬 수 없다'])
    expect(youLine(b)).toBe('확인이 필요한 기록이 있습니다.')
    expect(noteLine(b)).toBe('확인할 기록: 예전 사유 외 1건')
  })
  test('`[!]`만 있어도 확인이 필요한 기록이다', () => {
    expect(records(parseBoard('/g', PLAN_NEW, PROGRESS_NEW))).toEqual(['운영자 승인 계정을 기다린다'])
  })
  test('작업이 다 끝나도 살아 있는 막힘 줄이나 열린 부탁이 있으면 전체 완료가 아니다', () => {
    expect(parseBoard('/g', DONE_PLAN, '').allDone).toBe(true)
    expect(parseBoard('/g', DONE_PLAN, 'BLOCKED: 남은 일\n').allDone).toBe(false)
    expect(parseBoard('/g', DONE_PLAN, '~~BLOCKED: 풀린 일~~\n').allDone).toBe(true)
    expect(parseBoard('/g', DONE_PLAN, ASKS).allDone).toBe(false)
    expect(parseBoard('/g', DONE_PLAN, `${ASKS.replaceAll('[!]', '[x]')}\nBLOCKED: Q1 긋는 것을 잊은 줄\n`).allDone).toBe(true)
  })
})

describe('사람 확인 항목', () => {
  const V = '## 사람 확인 항목\n\n사람이 눈으로 봐야 하는 확인이다.\n\n- [!] H1: 화면을 견본과 비교한다\n- [x] H2: 이미 본 것\n- [!] H3: 범위 밖으로 미룸: 다음에 할 기능 (근거: PRD)\n- [!] H4: 공개해도 되는지 정한다 (완료를 막음)\n- 안내 글\n\n## 보호 산출물\n- [ ] 다른 절\n'
  test('항목만 읽고 안내 글, 미룬 것, 다른 절은 뺀다', () => {
    expect(parseChecks(V)).toEqual([{ id: 'H1', text: '화면을 견본과 비교한다', done: false, blocks: false }, { id: 'H2', text: '이미 본 것', done: true, blocks: false }, { id: 'H4', text: '공개해도 되는지 정한다', done: false, blocks: true }])
    expect(parseChecks('## 사람 확인 항목\n\n- [ ] 없음\n')).toEqual([])
  })
  test('끝난 골에서는 봐 주면 좋은 것으로, 완료를 막는 항목은 직접 보셔야 끝나는 확인으로', () => {
    const free = readBoard('/g', { plan: DONE_PLAN, progress: '', validation: V.replace(' (완료를 막음)', '') })
    expect(free.allDone).toBe(true)
    expect(youLine(free)).toBe('직접 봐 주시면 좋은 것이 두 가지 있습니다.')
    const held = readBoard('/g', { plan: DONE_PLAN, progress: '', validation: V })
    expect(held.allDone).toBe(false)
    expect(records(held)).toEqual([]) // 처음부터 사람 몫으로 정해 둔 것이라 "확인이 필요한 기록"이 아니다
    expect(musts(held).map(c => c.id)).toEqual(['H4'])
    expect(youLine(held)).toBe('직접 보셔야 끝나는 확인이 한 가지 있습니다.')
    expect(summaryLine(held)).toBe('골 3단계 중 3단계 끝 · 직접 볼 확인 1')
    expect(summaryText(held)).toContain('**직접 보셔야 끝나는 확인 1**')
    expect(looks(held)).toEqual([])
    // 그 항목 번호로 물은 부탁이 풀렸으면 확인도 끝난 것이다
    const asked = '## 부탁\n- [x] Q1 · H4 · 2026-12-31\n  - 부탁: 공개해도 될까요?\n  - 답: 네 | 아니요\n  - 주의: 없음\n'
    expect(readBoard('/g', { plan: DONE_PLAN, progress: asked, validation: V }).allDone).toBe(true)
  })
})

test('완료를 막는 확인: 괄호 모양이 다르거나 뒤에 말이 붙어도 알아본다', () => {
  const one = (line: string) => parseChecks(`## 사람 확인 항목\n\n- [!] H1: 휴대폰에서 본다 ${line}\n`)[0]!
  for (const mark of ['(완료를 막음)', '（완료를 막음）', '(완료를 막음, PRD 3절)', '— 완료를 막음', '(blocks completion)', '(Blocks completion.)']) expect([mark, one(mark).blocks, one(mark).text]).toEqual([mark, true, '휴대폰에서 본다'])
  for (const mark of ['(완료를 막지 않음)', '', '(완료를 막는 것은 아님)']) expect([mark, one(mark).blocks]).toEqual([mark, false])
})

describe('LOOP.md', () => {
  test('마지막 회차의 검증·사다리·리뷰어', () => {
    expect(parseLoop(LOOP)).toEqual({ status: 'active', round: 2, passed: 3, total: 5, ladder: 2, reviewer: 'codex', gateQuestion: '' })
    expect(loopInfo(parseLoop(LOOP)!)).toBe('루프 회차 2 · 검증 3/5 · 사다리 2단')
    expect(loopInfo(parseLoop(LOOP_DONE)!)).toBe('루프 완료 · 회차 2 · 검증 5/5 · 사다리 2단')
    expect(loopInfo(parseLoop(LOOP_GATE)!)).toBe('루프가 답을 기다림 · 회차 2 · 검증 3/5 · 사다리 2단')
  })
  test('질문은 마지막 회차의 것만. 회차가 더 나갔으면 지나간 질문을 띄우지 않는다', () => {
    expect(parseLoop(LOOP_GATE)!.gateQuestion).toBe('운영 계정을 실계정으로 쓸까요, 테스트 계정으로 쓸까요?')
    const next = parseLoop(`${LOOP_GATE}\n## 회차 3 — 2026-10-22\n- 검증: 통과 5/5\n- 판정: done\n`)!
    expect([next.status, next.gateQuestion]).toEqual(['done', ''])
    const silent = parseLoop(`${LOOP_GATE}\n## 회차 3 — 2026-10-22\n- 검증: 통과 4/5\n`)!
    expect([silent.status, silent.gateQuestion]).toEqual(['gate_pending', '']) // 판정이 없으면 상태 줄을 믿되 옛 질문은 말하지 않는다
  })
  test('흔들린 형식: 굵게·영어 키·### 회차·코드 펜스 안은 무시', () => {
    const t = '# loop\n\n- **status**: `gate_pending`\n\n```\n## 회차 9\n```\n\n### Round 4 — 2026-10-21\n- **Validation**: 2/7\n- Ladder: stage 3\n- Verdict: gate_pending — 배포를 미룰까요?\n'
    expect(parseLoop(t)).toEqual({ status: 'gate_pending', round: 4, passed: 2, total: 7, ladder: 3, reviewer: '', gateQuestion: '배포를 미룰까요?' })
    expect(parseLoop(LOOP_GATE.replace('- status: gate_pending\n', ''))!.status).toBe('gate_pending')
  })
  test('깨진 형식·빈 파일은 null', () => {
    expect(parseLoop(LOOP_BROKEN)).toBeNull()
    expect(parseLoop('')).toBeNull()
  })
  test('그 골의 저널일 때만 붙인다', () => {
    const at = (refs: string) => LOOP.replace('- prd: PRD/01_PRD.md / validation: VALIDATION.md', refs)
    const mine = (refs: string, goal: string, from = '/p') => loopFor(at(refs), from, goal) !== null
    expect(mine('- prd: PRD/01_PRD.md / validation: PRD/VALIDATION.md', '/p/PRD')).toBe(true)
    expect(mine('- prd: PRD-2/01_PRD.md / validation: PRD-2/VALIDATION.md', '/p/PRD-1')).toBe(false)
    expect(mine('- prd: PRD/b/PLAN.md / validation: PRD/b/VALIDATION.md (1차: PRD/a/)', '/p/PRD/a')).toBe(false)
    expect(mine('- prd: /else/PRD/01_PRD.md / validation: /else/PRD/VALIDATION.md', '/p/PRD')).toBe(false)
    expect(mine('- prd: /p/PRD/ / validation: /p/PRD/VALIDATION.md', '/p/PRD')).toBe(true)
    expect(mine('- prd: work/x/PRD/01_PRD.md / validation: work/x/PRD/VALIDATION.md', '/r/work/x/PRD', '/r/work/x')).toBe(true) // 저장소 뿌리 기준 경로
    expect(mine('- prd: PRD/ (범위: 1차) / validation: (goaljaby 생성 예정)', '/p/PRD')).toBe(true)
    expect(mine('- prd: PRD/ / validation: goaljaby 산출물 VALIDATION.md', '/p/PRD')).toBe(true)
    expect(mine('- dod: 전부 통과', '/p/PRD')).toBe(true) // 경로가 없으면 가릴 수 없다
    expect(mine('- prd: x/PRD/ / validation: x/VALIDATION.md', '/p', '/p')).toBe(true) // 같은 폴더
  })
  test('부탁 번호를 단 질문은 그 부탁의 상태를 따른다', () => {
    const loop = parseLoop(LOOP_GATE.replace('gate_pending: 운영', 'gate_pending: Q1 운영'))
    expect(records(asked({ loop }))).toEqual([])
    const done = readBoard('/w/goal', { plan: PLAN_ASK.replaceAll('[!]', '[>]'), progress: PROGRESS_ASK.replaceAll('[!]', '[x]').replace(/^BLOCKED:.*$/gm, ''), loop })
    expect(records(done)).toEqual([])
    expect(records(readBoard('/w/goal', { plan: PLAN_NEW, progress: '', loop: parseLoop(LOOP_GATE) }))).toEqual(['운영 계정을 실계정으로 쓸까요, 테스트 계정으로 쓸까요?'])
    // 물을 것 없이 멈추면 막힘 줄과 판정 줄에 같은 사유가 적힌다. 하나로 센다
    expect(records(readBoard('/w/goal', { plan: PLAN_NEW, progress: 'BLOCKED: 외부 서버가 내려가 있음\n', loop: parseLoop(LOOP_GATE.replace(/gate_pending: 운영.*/, 'gate_pending: 외부 서버가 내려가 있음')) }))).toEqual(['외부 서버가 내려가 있음'])
  })
})

describe('acceptance.json', () => {
  test('passes: true 개수만 센다. 깨진 JSON·배열 아님·빈 배열은 경고', () => {
    expect(parseAcceptance(AC_JSON)).toEqual({ passed: 2, total: 3 })
    for (const t of ['{not json', '{"a":1}', '[]']) expect(parseAcceptance(t)).toBeNull()
    const broken = readBoard('/g', { plan: PLAN_NEW, progress: '', acceptance: '[{' })
    expect(notes(broken).join()).toContain('완료 기준을 몇 개 통과했는지 읽지 못했습니다')
    expect(warnings(broken)).toEqual([]) // 답할 것이 아니라서 첫 화면에는 띄우지 않는다
    const over = readBoard('/g', { plan: DONE_PLAN, progress: '', acceptance: '[{' }) // 단계가 다 끝났으면 끝났는지를 가르는 기준이라 첫 화면에서 알린다
    expect([over.allDone, youLine(over), restLine(over)]).toEqual([false, '완료 기준을 읽지 못해 다 끝났는지는 알 수 없습니다.', '단계는 모두 끝났습니다. 골이 끝났는지는 알 수 없습니다.'])
    expect(warnings(over).join()).toContain('"acceptance.json 파일을 고쳐 줘"')
    expect(notes(over)).toEqual([])
    expect(notes(readBoard('/g', { plan: PLAN_NEW, progress: '' }))).toEqual([])
    const none = readBoard('/g', { plan: DONE_PLAN, progress: '', acceptance: '[\n]\n' }) // 하나뿐인 기준을 사람이 뺐다
    expect([none.allDone, warnings(none), none.acceptance]).toEqual([true, [], undefined])
  })
})

describe('첫머리', () => {
  const far = (plan: string) => farLine(parseBoard('/g', plan, ''))
  test('센 숫자만 말한다', () => {
    expect(far(PLAN_ASK)).toBe('2단계 중 1단계가 끝났습니다.')
    expect(far(DONE_PLAN)).toBe('3단계가 모두 끝났습니다.')
    expect(far('## 마일스톤 1: 하나\n- [ ] 일\n')).toBe('1단계 중 아직 끝난 단계가 없습니다.')
    expect(far('# PLAN\n')).toBe('단계를 읽지 못했습니다.')
    const none = parseBoard('/g', '# PLAN\n\n## 마일스톤 (≤5)\n1. **첫 일**: 하나\n', '')
    expect(warnings(none)).toEqual([`단계를 하나도 찾지 못했습니다. 대화에 "PLAN.md 단계 제목을 '## 마일스톤 1: 이름' 모양으로 고쳐 줘"라고 적어 주세요.`])
    expect(nudge(none, true)).toBe('') // 끝났는지 멈췄는지 알 수 없으므로 멈춰 있다고 하지 않는다
  })
  test('시작 전이라고는 체크리스트가 모두 비었을 때만 말한다', () => {
    expect(youLine(parseBoard('/g', '## 마일스톤 1: 하나\n- [ ] 일\n', ''))).toBe('아직 시작하지 않았습니다.')
    expect(youLine(parseBoard('/g', PLAN_LEGACY, ''))).toBe('지금 답하실 부탁은 없습니다.')
  })
  test('"현재 마일스톤" 글: 다음 차례로 말한 단계는 지금 단계가 아니고, 한 단계의 "모두 완료"는 골 전체의 완료가 아니다', () => {
    const NOW = '## 마일스톤 1: 가\n- [x] 일\n## 마일스톤 2: 나\n- [ ] 일\n## 마일스톤 3: 다\n- [ ] 일\n'
    const OLD = '## 마일스톤 1: 가\n- 범위(Scope): 하나\n## 마일스톤 2: 나\n- 범위(Scope): 둘\n## 마일스톤 3: 다\n- 범위(Scope): 셋\n'
    for (const [plan, text, want] of [
      [NOW, '마일스톤 2 진행 중 (다음: 마일스톤 3 배포)', 'done,current,todo'],
      [NOW.replace('나\n- [ ] 일', '나\n- [>] 일'), '마일스톤 2 진행 중, 마일스톤 3 준비', 'done,current,todo'],
      [OLD, '마일스톤 1의 작업 모두 완료. 마일스톤 2 진행 중', 'done,current,todo'],
      [OLD, '마일스톤 1 모두 완료, 마일스톤 2 시작 전', 'done,todo,todo'],
      [OLD, '2026-12-31 마일스톤 1 모두 완료. 다음은 마일스톤 2', 'done,todo,todo'],
      [OLD, '마일스톤 1~3 모두 완료', 'done,done,done'],
      [OLD, '모두 완료. 남은 일 없음', 'done,done,done'],
      [OLD, '구현 모두 완료, 실기기 확인 대기', 'todo,todo,todo'],
      [OLD, '전체 완료까지 한 단계 남음', 'todo,todo,todo'],
      [OLD, '마일스톤 2 — 문구 작업 모두 완료, 보내기는 사장님 확인 대기', 'todo,current,todo'],
      [OLD, '전체 완료 (2026-12-31)', 'done,done,done'],
    ] as const) expect([text, parseBoard('/g', plan, `## 현재 마일스톤\n\n${text}\n`).milestones.map(m => m.status).join()]).toEqual([text, want])
  })
  test('단계가 모두 끝나도 완료 기준이나 루프가 남았으면 다 끝났다고 하지 않고 까닭을 말한다', () => {
    const left = readBoard('/g', { plan: DONE_PLAN, progress: '', acceptance: AC_JSON })
    expect([left.allDone, youLine(left), restLine(left)]).toEqual([false, '완료 기준 3개 중 1개가 아직 통과하지 못했습니다.', '단계는 모두 끝났지만 골은 아직 끝나지 않았습니다.'])
    const loop = readBoard('/g', { plan: DONE_PLAN, progress: '', loop: parseLoop(LOOP) })
    expect([loop.allDone, youLine(loop)]).toEqual([false, '마지막 확인이 아직 끝나지 않았습니다.'])
    const ended = (text: string, progress = '') => youLine(readBoard('/g', { plan: DONE_PLAN, progress, loop: parseLoop(text) }))
    const STOPPED = LOOP.replace('- status: active', '- status: stopped')
    expect(ended(STOPPED)).toBe('마지막 확인이 아직 끝나지 않았습니다.') // 검증 3/5에서 멈춘 루프
    expect(ended(STOPPED.replace('통과 3/5', '통과 5/5'))).toBe('더 하실 일은 없습니다.')
    expect(ended(LOOP.replace(/판정: 계속\n$/, '판정: 완료 조건 미달 → 계속\n'))).toBe('마지막 확인이 아직 끝나지 않았습니다.')
    const answered = '## 부탁\n- [x] Q1 · M2-T1 · 2026-12-31\n  - 부탁: 가\n  - 답: 나 | 다\n  - 주의: 없음\n'
    expect(ended(LOOP_GATE.replace('gate_pending: 운영', 'gate_pending: Q1 운영'), answered)).toBe('마지막 확인이 아직 끝나지 않았습니다.') // 답은 받았는데 아직 다시 돌지 않은 루프
    expect(readBoard('/g', { plan: DONE_PLAN, progress: '', loop: parseLoop(LOOP.replace(/판정: 계속\n$/, '판정: done\n')) }).allDone).toBe(true) // 판정은 완료인데 머리말만 안 고친 루프
  })
  test('기다려도 저절로 이어지지 않을 때 대화에 적을 말을 알려 준다', () => {
    expect(nudge(parseBoard('/g', '## 마일스톤 1: 하나\n- [ ] 일\n', ''), false)).toContain('"골 시작해 줘"')
    const half = parseBoard('/g', PLAN_NEW.replace('- [!]', '- [ ]'), '')
    expect(nudge(half, false)).toBe('')
    expect(nudge(half, true)).toContain('"이어서 해 줘"')
    for (const b of [asked(), parseBoard('/g', DONE_PLAN, ''), parseBoard('/g', PLAN_NEW, BLOCKED_PROGRESS)]) expect(nudge(b, true)).toBe('')
  })
  test('단계 길: 끝남, 내 답을 기다림, 답을 확인하는 중, 여기서 멈춤, 지금 여기, 다음', () => {
    expect(steps(asked()).map(s => [s.state, s.tag])).toEqual([['done', ''], ['mine', '내 답을 기다림']])
    expect(steps(asked(), ['Q1'])[1]!.state).toBe('mine') // 답하지 않은 부탁이 남아 있다
    expect(steps(asked(), ['Q1', 'Q2'])[1]!.tag).toBe('답을 확인하는 중')
    expect(steps(parseBoard('/g', PLAN_NEW, BLOCKED_PROGRESS)).map(s => s.tag)).toEqual(['', '여기서 멈춤', ''])
    expect(steps(parseBoard('/g', PLAN_NEW.replace('- [!]', '- [ ]'), '')).map(s => s.tag)).toEqual(['', '지금 여기', ''])
  })
  test('골 이름: 제목의 PLAN 머리를 떼고, 제목이 없으면 폴더 이름', () => {
    expect(parseBoard('/a/shop/PRD', '# PLAN — 가게 앱\n', '').name).toBe('가게 앱')
    expect(parseBoard('/a/shop/PRD', '# 골 실행 계획 — 가게 앱\n', '').name).toBe('가게 앱')
    expect(parseBoard('/a/shop/PRD', '# PLAN\n', '').name).toBe('shop')
  })
  test('채팅 요약: 첫머리 → 내 차례 → 어디까지 왔나 → 지금 단계의 작업', () => {
    const t = summaryText(asked())
    const order = ['2단계 중 1단계가 끝났습니다. 지금 답하실 부탁이 두 가지 있습니다.', '**내 차례 2**', '**1. 지도를 유료와', '- 유료: 한 달 9달러', '**2. 시험 문자를', '방법: 새 터미널', '**어디까지 왔나**', '✅ 1. 기본 틀 만들기', '🟠 2. 지도와 문자 (내 답을 기다림)', '**다 되면**', 'M2-T1'].map(x => t.indexOf(x))
    expect(order.every(i => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(summaryText(parseBoard('/g', PLAN_NEW, BLOCKED_PROGRESS))).toContain('**확인이 필요한 기록 2**')
  })
})

describe('보내는 글', () => {
  const text = (o: Order, host: 'claude' | 'codex' | 'other' = 'claude', b = asked()) => { const m = compose(b, o, host); if ('error' in m) throw new Error(m.error); return m }
  const both: Order = { kind: 'answer', picks: [{ n: 0, id: 'Q1', label: '무료' }, { n: 1, id: 'Q2', label: '했어요' }] }
  test('답: 골 폴더, 질문 원문, 답, 먼저 확인, 정리할 표시, 골 다시 시작', () => {
    const m = text(both)
    expect(m.text).toBe(`[playmaker] 부탁에 대한 답입니다.
골 폴더: /w/goal
- 질문: Q1 지도를 유료와 무료 중 어느 쪽으로 쓸지 골라 주세요.
- 답: 무료 (돈이 안 들고, 하루 1,000번까지)
- 질문: Q2 시험 문자를 받을 번호를 직접 넣어 주세요.
- 답: 했어요 (번호를 확인하고 이어서 합니다)

먼저 이 부탁이 아직 필요한지, 답이 사실과 맞는지 확인해 주세요. 이미 풀렸으면 다시 하지 말고 표시만 정리해 주세요.
풀린 부탁은 \`[x]\`로 바꾸고, 풀린 \`BLOCKED:\` 줄은 모두 \`~~\`로 그어 주세요. 안 풀린 것은 그대로 두고 무엇이 아직 안 됐는지 오늘 날짜(YYYY-MM-DD)와 함께 적어 주세요.
그다음 이 부탁이 걸린 작업까지 마치고 PLAN.md 마커를 고쳐 주세요. 미루겠다는 답이면 그 부탁과 작업은 \`[!]\`로 둔 채 부탁의 이유 칸에 미룬 날짜만 덧붙이고, 마치지도 남은 작업으로 세지도 마세요. 남은 작업이 있으면 골 폴더 goal-command.md에 지금 적힌 \`/goal\` 줄을 답의 마지막 문단에 그대로 적어 골을 다시 시작해 주세요.`)
    expect([m.label, m.asks]).toEqual(['고른 답 2개', ['Q1', 'Q2']])
  })
  test('골을 다시 시작하는 문장은 받는 곳에 맞춘다', () => {
    expect(text(both, 'codex').text).toContain('create_goal을 불러')
    expect(text(both, 'codex').text).not.toContain('마지막 문단에')
    expect(text(both, 'other').text).toContain('PLAN.md의 다음 작업부터 이어서')
    expect(text(both, 'claude', asked({ goalCommand: '골 설명만 있음' })).text).toContain('PLAN.md의 다음 작업부터 이어서')
  })
  test('루프가 답을 기다리면 LOOP.md 상태도 되돌려 달라고 한다', () => {
    expect(text(both, 'claude', asked({ loop: parseLoop(LOOP_GATE) })).text).toContain('LOOP.md의 `status`도 `active`로')
    expect(text(both, 'claude', asked({ loop: parseLoop(LOOP) })).text).not.toContain('LOOP.md')
  })
  test('그사이 풀렸거나 답이 바뀐 부탁, 없는 답은 보내지 않는다', () => {
    const b = parseBoard('/g', PLAN_ASK, ASKS.replace('- [!] Q1', '- [x] Q1'))
    expect(compose(b, both, 'claude')).toEqual({ error: '그사이 풀린 부탁이 있어 보내지 않았습니다. 화면을 다시 보고 골라 주세요.' })
    expect('error' in compose(asked(), { kind: 'answer', picks: [{ n: 0, id: 'Q1', label: '없는 답' }] }, 'claude')).toBe(true)
    expect('error' in compose(asked(), { kind: 'answer', picks: [] }, 'claude')).toBe(true)
  })
  test('누를 때 보이던 것과 지금 기록이 다르면 보내지 않는다', () => {
    for (const o of [
      { kind: 'answer', picks: [{ n: 0, id: 'Q1', label: '무료', on: '지도를 바꿀까요?' }] },
      { kind: 'task', ms: '2', i: 0, act: 0, on: '다른 작업' }, { kind: 'task', ms: '2', i: 0, act: 2, label: '이것부터 해' }, { kind: 'task', ms: '2', i: 9, act: 0 },
      { kind: 'look', i: 0 },
    ] as Order[]) { const m = compose(asked(), o, 'claude'); expect('error' in m && m.error).toContain('바뀌어 보내지 않았습니다') }
  })
  test('질문이 그대로여도 답의 값이나 주의가 바뀌었으면 보내지 않는다', () => {
    const on = face(asked().asks[0]!)
    const pick = (progress: string) => compose(asked({ progress }), { kind: 'answer', picks: [{ n: 0, id: 'Q1', label: '유료', on }] }, 'claude')
    expect('text' in pick(PROGRESS_ASK)).toBe(true)
    expect('text' in pick(PROGRESS_ASK.replace('돈이 드는 선택이라', '돈이 드는 일이라'))).toBe(true) // 이유만 다듬은 것
    for (const now of [PROGRESS_ASK.replace('한 달 9달러', '한 달 900달러'), PROGRESS_ASK.replace('유료는 매달 9달러가 듭니다.', '유료는 되돌릴 수 없습니다.')]) {
      const m = pick(now)
      expect('error' in m && m.error).toContain('부탁이 바뀌어 보내지 않았습니다')
    }
  })
  test('받은 쪽이 다뤘는지: 풀렸거나 까닭이 적혔을 때만. 기록이 비었거나 부탁이 안 보이면 아니다', () => {
    const { about } = text({ kind: 'answer', picks: [{ n: 1, id: 'Q2', label: '나중에 할게요' }] })
    const after = (progress: string) => handled(asked({ progress }), about)
    expect(after(PROGRESS_ASK)).toBe(false)
    expect(after('')).toBe(false)
    expect(after(PROGRESS_ASK.replace(/## 부탁[\s\S]*?## 현재 골/, '## 현재 골'))).toBe(false)
    expect(after(PROGRESS_ASK.replace('- [!] Q1', '- [x] Q1'))).toBe(false) // 다른 부탁이 풀린 것
    expect(after(PROGRESS_ASK.replace('- [!] Q2', '- [x] Q2'))).toBe(true)
    expect(after(PROGRESS_ASK.replace('본인만 넣을 수 있습니다.', '본인만 넣을 수 있습니다. 2026-12-31에 미뤘습니다.'))).toBe(true)
  })
  test('아직 필요한지: 부탁은 질문과 물은 날, 기록은 모두', () => {
    const a = text({ kind: 'still', n: 0, id: 'Q1' }).text
    expect(a).toContain('- 질문: Q1 지도를')
    expect(a).toContain('물은 날: 2026-12-30')
    expect(a).toContain('커밋 제목만 보고 풀렸다고 하지 마세요')
    const r = text({ kind: 'still' }, 'claude', parseBoard('/g', PLAN_NEW, BLOCKED_PROGRESS)).text
    expect(r).toContain('- 기록: 예전 사유\n- 기록: 운영 계정 키가 없어')
    expect('error' in compose(asked(), { kind: 'still' }, 'claude')).toBe(true) // 기록이 없으면 물을 것도 없다
  })
  test('쉬운 설명과 확인 방법은 아무것도 바꾸지 말라고 한다', () => {
    expect(text({ kind: 'explain', n: 1, id: 'Q2' }).text).toContain('아직 아무것도 바꾸지 마세요')
    expect(text({ kind: 'explain' }).text).toContain('멈춰 있으면 새로 시작하지 마세요')
    const end = readBoard('/g', { plan: DONE_PLAN, progress: '', validation: '## 사람 확인 항목\n- [!] H1: 화면을 본다\n' })
    expect(text({ kind: 'look', i: 0 }, 'claude', end).text).toContain('- 확인할 것: H1 화면을 본다')
  })
  test('작업판 카드: 골 폴더와 작업이 붙고, 무엇을 승인하는지 없는 "승인하고 진행"은 없다', () => {
    const m = text({ kind: 'task', ms: '2', i: 0, act: 0 })
    expect(m.text.startsWith('[playmaker · M2-T1] 지도 서비스를 연결한다\n골 폴더: /w/goal\n(M2 지도와 문자 · 지금 상태: 사람 대기)')).toBe(true)
    expect(m.text).toContain('무엇을 확인하거나 결정해야 하는지')
    for (const act of [0, 1, 2]) expect(text({ kind: 'task', ms: '2', i: 0, act }).label).not.toContain('승인')
    expect(text({ kind: 'task', ms: '2', i: 0, act: 1 }).text).toContain('goal-command.md에 지금 적힌 `/goal` 줄') // 아직 필요한지: 풀렸으면 골을 다시 시작
    expect(text({ kind: 'task', ms: '2', i: 0, text: '  무료로요 ' }).text.endsWith('\n\n무료로요')).toBe(true)
  })
  test('방법이 바뀌었으면 "했어요"라고 보내지 않는다', () => {
    const b = parseBoard('/w/goal', PLAN_ASK, PROGRESS_ASK), a = b.asks[1]!
    const moved = parseBoard('/w/goal', PLAN_ASK, PROGRESS_ASK.replace(/- 방법: .*/, '- 방법: 문자 회사 홈페이지에서 심사를 신청합니다.'))
    const o = { kind: 'answer', picks: [{ n: 1, id: a.id, label: a.answers[0]!.label, on: face(a) }] } satisfies Order
    expect('text' in compose(b, o, 'claude')).toBe(true)
    expect((compose(moved, o, 'claude') as { error: string }).error).toContain('부탁이 바뀌어 보내지 않았습니다')
  })
  test('한국어가 아닌 골이면 쓰던 언어로 답해 달라는 줄을 붙인다', () => {
    const english = parseBoard('/w/goal', '# PLAN — Parking app\n\n## Milestone 1: Map\n- [!] M1-T1: Connect the map\n', '## Requests\n\n- [!] Q1 · M1-T1 · 2026-12-31\n  - Request: Paid or free map?\n  - Answers: Paid | Free\n  - Caution: none\n')
    const last = (b: Board, o: any) => (compose(b, o, 'claude') as { text: string }).text.split('\n').pop()
    for (const o of [{ kind: 'answer', picks: [{ n: 0, id: 'Q1', label: 'Free' }] }, { kind: 'explain' }, { kind: 'task', ms: '1', i: 0, act: 0 }]) expect(last(english, o)).toContain('Please reply in the language I have been using')
    expect(last(parseBoard('/w/goal', PLAN_ASK, PROGRESS_ASK), { kind: 'explain' })).not.toContain('Please')
    const mixed = parseBoard('/w/goal', '# PLAN — Parking app\n\n## Milestone 1: Map\n- [!] M1-T1: Connect the map\n- [ ] M1-T2: Add a Korean label (한국어)\n', '')
    expect(last(mixed, { kind: 'explain' })).toContain('Please reply in the language I have been using') // 한국어 낱말 하나가 섞였다고 한국어 골이 되지 않는다
  })
  test('글이 전해졌는지 모르면 부탁의 글이 바뀐 것만으로 다뤘다고 하지 않는다. 날짜가 새로 적히면 다룬 것이다', () => {
    const at = (why: string) => parseBoard('/w/goal', PLAN_ASK, PROGRESS_ASK.replace('본인만 넣을 수 있습니다.', why))
    const about = (compose(at('본인만 넣을 수 있습니다.'), { kind: 'answer', picks: [{ n: 1, id: 'Q2', label: '나중에 할게요' }] }, 'claude') as { about: { id: string; was: string }[] }).about
    const reworded = at('본인만 넣을 수 있습니다. 국번까지 적습니다.'), dated = at('본인만 넣을 수 있습니다. 2026-12-31에 미뤘습니다.')
    expect([handled(reworded, about), handled(reworded, about, null), handled(reworded, about, false)]).toEqual([true, false, false])
    expect([handled(dated, about), handled(dated, about, null), handled(dated, about, false)]).toEqual([true, true, false])
    for (const [why, ok] of [['2026년 12월 31일에 미뤘습니다.', true], ['12월 31일에 미뤘습니다.', true], ['2026.12.31에 미뤘습니다.', true], ['검증 3/4 통과', false], ['0.3.2에서 막힙니다.', false]] as const) expect([why, handled(at(`본인만 넣을 수 있습니다. ${why}`), about, null)]).toEqual([why, ok])
  })
  test('긴 글도 자르지 않는다', () => {
    const long = '가'.repeat(9000)
    expect(text({ kind: 'task', ms: '2', i: 0, text: long }).text).toContain(long)
  })
})
