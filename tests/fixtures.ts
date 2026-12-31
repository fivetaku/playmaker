// ── fixtures ────────────────────────────────────────────────
// goaljaby 0.7+ 체크리스트 형식
export const PLAN_NEW = `# PLAN
## 마일스톤 1: 스캐폴딩
- 범위(Scope): 프로젝트 생성, DB 스키마
- 완료 조건: 빌드 통과

작업 (상태: \`[ ]\` 대기 · \`[>]\` 진행 · \`[x]\` 완료 · \`[!]\` 사람 대기)
- [x] M1-T1: 프로젝트를 생성한다
- [x] M1-T2: DB 스키마를 만든다

## 마일스톤 2: 인증
- 범위(Scope): OAuth, 승인 게이트
- [>] M2-T1: OAuth 콜백을 연결한다
- [!] M2-T2: 운영자 승인 계정을 기다린다
- [ ] M2-T3: 마일스톤 검증을 실행한다

## 마일스톤 3: 배포
- [ ] M3-T1: 배포 설정을 만든다
`
export const PROGRESS_NEW = `# PROGRESS
## 현재 골
인증까지 붙인 MVP를 배포한다.
## 현재 마일스톤
M2 인증
## 완료
- **M1 스캐폴딩** (2026-10-13)
## 마지막 검증 결과

\`\`\`text
2026-10-13 npm run build 통과
\`\`\`
## 실패 시도
- (없음)
`

// goaljaby 0.6 형식 (체크리스트 없음) + 병렬 진행·사람 대기 (tesladesk media-path-fix 패턴)
export const PLAN_LEGACY = `# PLAN
## 마일스톤 1: 송신 위임
- 범위(Scope): 위임 로직, 후보 완화(prflx, 주소 없음)
- 완료 조건: 테스트 통과
## 마일스톤 2: 실차 기록
- 범위(Scope): 화면 표시 확인, 3초 측정
## 마일스톤 3: 네트워크 스파이크
- 범위(Scope): S1 인터넷 공유, S2 별칭 유지
## 마일스톤 4: 배포
- 범위(Scope): 서명, 설치
`
export const PROGRESS_LEGACY = `# PROGRESS
## 현재 골
실차에서 3초 안에 화면이 뜬다.
## 현재 마일스톤
M2 실차 기록 — 화면 표시 확인 완료, 3초 기준은 사람 측정 대기. M3 — S1은 사용자 동석 대기.
## 완료
- **M1 송신 위임** (2026-09-14)
  - WebRTCTransport.swift 수정
  - 관련 테스트 추가
- 메모: 배포 체크리스트는 나중에 정리
## 실패 시도
- 1차: ICE 후보 누락
`

// 사람이 손으로 쓴 표 형식 PLAN (tesladesk PRD 패턴)
export const PLAN_TABLE = `# PLAN
## 마일스톤과 통과 조건
| 단계 | 허용 범위 | 통과 조건 | 책임 |
|---|---|---|---|
| M1a 최소 진단 준비 | 설정 후보, 진단 페이지·타이머 | 테스트 | 에이전트 |
| M1b 사람 수행 실차 진단 | 핫스팟 확인 | 원자료 | 사람 |
`

// canonical + ### 헤딩 혼합
export const PLAN_MIXED = `# PLAN
## 마일스톤 1: 기본
- [x] M1-T1: 기본 작업
### M2 추가 작업
- [>] M2-T1: 추가 작업을 한다
`

// ── insane-loop 저널(LOOP.md) ──
export const LOOP = `# insane-loop 저널: 인증 MVP

- status: active
- dod: VALIDATION 전체 통과 + blocking 가정 0
- prd: PRD/01_PRD.md / validation: VALIDATION.md
- reviewer: codex (사다리2단)
- redrive: none
- blocking_assumptions_remaining: [2]

## 회차 1 — 2026-10-20
- 검증: 통과 1/5 / 실패 항목: A2, A3, A4, A5
- 사다리 단계: 1 / 리뷰어: self
- 적용 태스크: 스캐폴딩
- 판정: 계속

## 회차 2 — 2026-10-21
- 검증: 통과 3/5 / 실패 항목: A4, A5
- 사다리 단계: 2 / 리뷰어: codex
- 적용 태스크: OAuth 콜백
- 판정: 계속
`
export const LOOP_GATE = LOOP.replace('- status: active', '- status: gate_pending').replace(/- 판정: 계속\n$/, '- 판정: gate_pending: 운영 계정을 실계정으로 쓸까요, 테스트 계정으로 쓸까요?\n')
export const LOOP_DONE = LOOP.replace('- status: active', '- status: done').replace('통과 3/5 / 실패 항목: A4, A5', '통과 5/5').replace(/- 판정: 계속\n$/, '- 판정: done\n')
export const LOOP_BROKEN = `# 메모\n\n아무 형식 없는 글입니다. status 줄도 회차도 없습니다.\n\n- 그냥 목록\n`

// ── goaljaby 0.9: BLOCKED 줄과 acceptance.json ──
export const BLOCKED_PROGRESS = `# PROGRESS
## 재개 순서
1. 이 파일을 읽는다.
## 현재 골
인증까지 붙인 MVP를 배포한다.
## 현재 마일스톤
M2 인증
## 리스크 / 블로커

BLOCKED: 예전 사유
- 시도 1: a → 실패

BLOCKED: 운영 계정 키가 없어 OAuth 콜백 검증을 통과시킬 수 없다
- 실패한 명령 또는 기준: npm run e2e
- 다음 안전한 선택지: 테스트 계정 사용 / 사람이 키 제공
`
export const AC_JSON = JSON.stringify([
  { id: 'AC-01', criterion: 'a', check_command: 'npm test', passes: true, evidence: 'ok' },
  { id: 'AC-02', criterion: 'b', check_command: 'npm run e2e', passes: false, evidence: '' },
  { id: 'AC-03', criterion: 'c', check_command: 'npm run build', passes: true, evidence: 'ok' },
])

// ── goaljaby 0.12: 부탁 ── 멈춘 골이 남기는 글 그대로의 모양
export const PLAN_ASK = `# PLAN — 주차 안내 앱

## 마일스톤 1: 기본 틀 만들기
- 목적: 나머지 작업이 올라갈 빈 앱을 만든다
- [x] M1-T1: 첫 화면을 만든다

## 마일스톤 2: 지도와 문자
- 목적: 자리를 지도에 보이고 필요할 때 문자를 보낸다
- [!] M2-T1: 지도 서비스를 연결한다
- [!] M2-T2: 실제 문자 한 통을 보내 확인한다
- [ ] M2-T3: 전체 확인을 돌린다
`
const RULE = '답이 버튼으로 오든 대화로 오든 다른 일보다 먼저 정리한다. 풀렸으면 `[!]`를 `[x]`로 바꾸고 `- 결과: <날짜> <받은 답>`을 더한다.'
export const ASKS = `## 부탁

${RULE}

- [!] Q1 · M2-T1 · 2026-12-30
  - 부탁: 지도를 유료와 무료 중 어느 쪽으로 쓸지 골라 주세요.
  - 이유: 돈이 드는 선택이라 사람이 정하기로 되어 있습니다.
  - 답: 유료 (한 달 9달러, 하루 10만 번까지) | 무료 (돈이 안 들고, 하루 1,000번까지)
  - 주의: 유료는 매달 9달러가 듭니다.
  - 확인: config.json의 map_provider
  - 원문: check.py AssertionError: map_provider 미정
- [!] Q2 · M2-T2 · 2026-12-30
  - 부탁: 시험 문자를 받을 번호를 직접 넣어 주세요.
  - 이유: 번호는 본인만 넣을 수 있습니다.
  - 방법: 새 터미널 창에 \`setphone\`을 붙여 넣고 번호를 입력합니다.
  - 답: 했어요 (번호를 확인하고 이어서 합니다) | 나중에 할게요 (이 작업은 끝나지 않은 채로 남습니다)
  - 주의: 없음
`
export const PROGRESS_ASK = `# PROGRESS

## 재개 순서

1. 이 파일을 끝까지 읽는다.

${ASKS}
## 현재 골

주차 자리를 지도에 보여 주고 문자를 보내는 앱을 끝낸다

## 현재 마일스톤

마일스톤 2

## 리스크 / 블로커

BLOCKED: Q1 지도 서비스 결정 대기
BLOCKED: Q2 받을 번호 대기

막혀서 멈출 때는 이 섹션에 \`BLOCKED:\` 한 줄을 적는다(형식은 RECOVERY.md).
`
export const GOAL_COMMAND = '/goal PLAN.md의 모든 작업이 `[x]`이면 완료다.\n'
