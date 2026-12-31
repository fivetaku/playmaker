export type TaskState = 'todo' | 'doing' | 'done' | 'waiting'

export type Task = {
  /** M2-T1 같은 안정 ID (goaljaby 0.7+ 체크리스트) */
  id?: string
  text: string
  state: TaskState
  /** 체크리스트가 아니라 마일스톤 상태에서 추정한 상태 */
  inferred: boolean
}

export type Milestone = {
  id: string
  name: string
  status: 'todo' | 'current' | 'done'
  /** 진행 중이지만 사람 판단·외부 입력을 기다리는 중 */
  waiting: boolean
  tasks: Task[]
  /** 이 마일스톤을 왜 하는지 (goaljaby 0.7.2+ `- 목적:` 줄) */
  purpose: string
  /** 이 마일스톤에서 하는 일 (`- 범위(Scope):` 줄) */
  scope: string
  doneWhen: string
  /** checklist: PLAN 체크리스트 / legacy: PROGRESS·범위에서 추정 */
  source: 'checklist' | 'legacy'
}

/** insane-loop 저널(LOOP.md)에서 읽은 루프 상태. 못 읽으면 Board에 붙지 않는다 */
export type Loop = {
  status: 'active' | 'gate_pending' | 'done' | 'stopped'
  /** 마지막 회차 번호 (회차 기록이 없으면 0) */
  round: number
  /** 마지막 회차 검증 통과 수 / 전체 수 */
  passed: number | null
  total: number | null
  /** 마지막 회차 사다리 단계 (1~3) */
  ladder: number | null
  /** 마지막 회차에 쓴 리뷰어, 없으면 머리말의 reviewer */
  reviewer: string
  /** 판정이 gate_pending일 때 사람에게 묻는 질문 */
  gateQuestion: string
}

/** 고를 수 있는 답 하나 */
export type Answer = {
  label: string
  /** 고르면 생기는 일 */
  effect: string
  /** 이 답에 걸린 주의(되돌릴 수 없음·돈·밖으로 나감). 없으면 '' */
  caution: string
}

/** 멈춘 골이 사람에게 남긴 부탁 한 건 (PROGRESS.md `## 부탁`의 `- [!] Q1 · M3-T2 · 2026-12-31` 묶음, goaljaby 0.12+) */
export type Ask = {
  id: string
  /** `[x]`로 정리되기 전이면 true */
  open: boolean
  taskId: string
  /** 물은 날 (YYYY-MM-DD). 없으면 '' */
  date: string
  text: string
  why: string
  /** 직접 해야 하는 일이면 어디서 무엇을 하는지 */
  how: string
  answers: Answer[]
  /** 주의 칸에 적힌 글 그대로. "없음"이면 '' */
  caution: string
  /** 주의 칸이 아예 없는 부탁. 위험한 답인지 알 수 없으므로 어떤 답이든 보내기 전에 한 번 더 확인한다 */
  unsure: boolean
}

/** VALIDATION.md `## 사람 확인 항목`의 한 줄 */
export type Check = {
  id: string
  text: string
  done: boolean
  /** `(완료를 막음)`이 붙은 항목 */
  blocks: boolean
}

export type Board = {
  dir: string
  /** 화면 위에 쓰는 이름 (PLAN.md 제목, 없으면 폴더 이름) */
  name: string
  goal: string
  milestones: Milestone[]
  /** 번호는 있는데 읽지 못한 단계 제목. 하나라도 있으면 전체 완료라고 하지 않는다 */
  unread: string[]
  failed: number
  lastValidation: string
  allDone: boolean
  /** PROGRESS는 끝났다는데 PLAN 체크리스트에 남은 일이 있는 단계 */
  mismatch: string[]
  /** 일은 모두 끝났는데 PROGRESS에 완료 기록이 없는 단계 이름 */
  unlogged: string[]
  /** 사람이 답할 부탁. 풀린 것(open: false)도 함께 있다 */
  asks: Ask[]
  /** 부탁 없이 살아 있는 `BLOCKED:` 줄의 사유. 여럿이면 모두, 사유가 비면 '' */
  blocks: string[]
  /** 사람이 눈으로 볼 항목 */
  checks: Check[]
  /** PROGRESS.md가 비어 있다. 다시 쓰는 중일 수 있어 부탁이 풀렸다고 보지 않는다 */
  blank: boolean
  /** goal-command.md에 `/goal` 줄이 있는가 (골을 다시 시작하는 문장이 달라진다) */
  goalCommand: boolean
  /** 끝나지 않았고 최근 7일 안에 PLAN 또는 PROGRESS가 바뀐 골 */
  active?: boolean
  /** PLAN 또는 PROGRESS가 마지막으로 바뀐 시각 */
  touched?: number
  /** 기록이 한동안 그대로다 (이 세션도 쉬고 있으면 멈춰 있을 수 있다고 알린다) */
  stale?: boolean
  /** band·자동 표시 여부 (자동: active, /playmaker 실행 시 항상) */
  show?: boolean
  /** 골 폴더나 그 위 2단계에 이 골의 insane-loop LOOP.md가 있고 읽을 수 있을 때만 */
  loop?: Loop
  /** PLAN.md 옆 acceptance.json의 `passes: true` 수 / 전체 수. 파일이 없거나 비면 붙지 않는다 */
  acceptance?: { passed: number; total: number }
  /** acceptance.json이 있는데 읽을 수 없는 JSON·형식일 때 */
  acceptanceInvalid?: boolean
}

/** 화면에서 보낸 글. 그 글로 시작한 턴이 끝날 때까지 새로 보내지 않는다 */
export type Pending = {
  /** 이 글을 보낸 골 폴더. 다른 골을 열어 둔 화면에 "답을 보냈다"고 하지 않게 */
  dir: string
  label: string
  task: string
  /** 보낸 글 전체: 어느 턴이 이 글로 시작했는지 알아본다. 첫 줄은 답마다 같아서 가릴 수 없다 */
  text: string
  /** 이 글로 답한 부탁 번호 */
  asks: string[]
  /** 이 글이 다루는 부탁의 보낼 때 모습. 달라지면 받은 쪽이 다룬 것이다 */
  about: { id: string; was: string }[]
  /** 부탁마다 보낸 답 (화면에 무엇을 골랐는지 남긴다) */
  picks: Record<string, string>
  at: number
  /** 이 글로 시작한 턴. 아직 시작하지 않았으면 null */
  turnId: string | null
  /** 다른 일이 돌고 있을 때 보내 차례를 기다리는 글 */
  queued: boolean
  /** 돌고 있던 턴에 끼워 넣은 질문이라 답이 끝난 때를 알 수 없다 */
  loose: boolean
}

declare module 'claude-code' {
  interface PluginState {
    playmaker: {
      board: Shaped<Board | null>
      screen: 'glance' | 'work'
      view: 'state' | 'milestone'
      expandDone: boolean
      pending: Shaped<Pending | null>
      selected: { key: string; on: string; compose: boolean } | null
      picks: Record<string, string>
      care: boolean
      unfolded: number | null
      webUrl: { dir: string; url: string } | null
      working: boolean
    }
  }
}
