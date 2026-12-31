English | [한국어](README.ko.md) | [中文](README.zh.md) | [日本語](README.ja.md) | [Español](README.es.md)

# playmaker (플레이메이커)

<p align="center">
  <img src="assets/playmaker-hero-01.png" alt="playmaker" width="320">
</p>

> **A live goal board inside Claude Code — see where your goal is, what is in progress, and what is waiting on you.**

goaljaby scores the goal; playmaker reads the whole pitch. playmaker is a Claude Code mod that reads the records in a goaljaby goal folder and shows them in a side pane. It opens on **what needs an answer from you**, written in plain language, and you answer by pressing a button. Next to that, the stages of the goal are listed by name so you can see how far it has come. No coding knowledge needed; when you want every single task, the **task board** tab has the waiting · doing · done board.

[Quick Start](#quick-start) • [What you see](#what-you-see) • [What it reads](#what-it-reads) • [Commands](#commands) • [Requirements](#requirements)

---

## Quick Start

### 1. Add the marketplace

```
/plugin marketplace add https://github.com/fivetaku/gptaku_plugins.git
```

### 2. Install

```
/plugin install playmaker
```

Codex: `codex plugin marketplace add fivetaku/gptaku_plugins`, then `codex plugin add playmaker@gptaku-plugins`.

### 3. Restart Claude Code

### 4. Open the board

```
/playmaker
```

playmaker looks two levels down from the current folder and opens the goal folder that changed most recently. If a goal is in progress and was touched in the last 7 days, the board opens by itself when the session starts. It also opens when you start a goal with `/goal` (including the `/goal` goaljaby sends after you approve).

To stop the board from opening at session start, set `PLAYMAKER_AUTO_OPEN=0` (`/playmaker` and `/goal` still open it).

---

## What you see

```
동네 빵집 예약 페이지
5단계 중 3단계가 끝났습니다.
지금 답하실 부탁이 한 가지 있습니다.
[한눈에 1] [작업판] [브라우저로 열기] [✕ 닫기]

내 차례 1                                      어디까지 왔나
╭──────────────────────────────────────────╮   ✓ 1. 첫 화면
│ 예약 확인 문자를 지금 켤까요?            │   ✓ 2. 예약 받기
│ 켜면 문자 한 통마다 요금이 나갑니다.     │   ✓ 3. 관리 화면
│                                          │   ● 4. 문자 알림 (내 답을 기다림)
│ ● 켜 주세요: 예약마다 문자가 나갑니다    │   · 5. 공개
│ ○ 나중에 켤게요: 문자 없이 먼저 엽니다   │   ⚑ 다 되면: 손님이 예약하고
╰──────────────────────────────────────────╯      확인 문자를 받는다
[고른 답 1개 보내기] 이 대화로 보냅니다.
```

The board's own labels are in Korean (한눈에 = at a glance, 작업판 = task board, 내 차례 = your turn, 고른 답 보내기 = send the chosen answers, 어디까지 왔나 = how far along, 다 되면 = when it is done). Requests, answers and stage names are shown as written in your goal folder, in any language. The message the board sends to your session is in Korean too, with a line asking the AI to reply in the language you have been using.

- **Your turn comes first.** The two lines at the top say how many stages are finished and whether something is waiting for your answer. They only state what was counted, never "almost there".
- **Answer by pressing.** Each request the AI left when it stopped shows why it matters, how to do it, the answers you can pick with what each one leads to, and the day it was asked. Pick several and send them together; they go straight into this session.
- **One more check for answers that are hard to undo.** If an answer costs money, goes out to other people or cannot be reversed, the board lists everything you are about to send and asks once more.
- **Locked while your answer is being handled.** Nothing new is sent until the AI has dealt with it, so two contradicting instructions never pile up. The lock opens once the AI updates the records; settled requests disappear, and postponed ones stay with the day you put them off. You can also choose not to wait. If you keep the same goal open in two windows, answer in only one of them.
- **Ask when unsure.** Press **쉽게 설명해 줘** (explain it simply) or **아직 필요한지 확인해 줘** (check whether this is still needed) and the AI answers in the session.
- **How far along.** Stages are listed in order by name; press one to unfold its description and tasks. In a narrow pane they appear below your requests.
- **When nothing is moving.** If the goal has not started, or its records have not changed for a while, the board tells you what to type in the conversation to get it going.
- **Goals without written requests.** If there is only a note saying the work is blocked, it appears as **확인이 필요한 기록** (a note to check), with one button that asks the AI to look into it and explain it in plain words.
- **When everything is done**, only the things worth seeing with your own eyes remain, each with a button that asks how to look at it. If a check that only you can do is still open, the board shows that first and does not call the goal finished.
- **Task board.** The waiting · doing · done board of cards. Press a card for actions that fit its state, or use **직접 쓰기…** (write your own). One button switches to a checklist per milestone.
- **Live.** Changes in the goal folder show up within 3 seconds (2 in the browser). playmaker only reads the records; the AI updates them.
- **Open in browser · Close.** **브라우저로 열기** opens the same screen in your default browser. **✕ 닫기** hides the pane and the line above the prompt; `/playmaker` brings them back.
- **It says so when records disagree.** If PLAN.md and PROGRESS.md contradict each other, or a stage heading cannot be read, the board shows ⚠ instead of guessing, together with what to type to have it fixed.

---

## What it reads

| On screen | Read from |
|---|---|
| Stages and tasks | PLAN.md checklist per milestone: `- [>] M2-T1: task` (`[ ]` waiting · `[>]` doing · `[x]` done · `[!]` needs a person). Without a checklist, status is inferred from PROGRESS.md and inferred cards are drawn dimmed |
| Your turn | Blocks marked `[!]` under `## Requests` in PROGRESS.md. goaljaby 0.12+ writes them |
| Notes to check | `BLOCKED:` lines in PROGRESS.md (lines struck through with `~~` are settled) and tasks marked `[!]` without a request |
| Worth seeing yourself | `## Human Checks` in VALIDATION.md. Items marked `(blocks completion)` appear as checks the goal cannot finish without |

A request looks like this. Write it the same way in a hand-made goal folder and it shows up.

```
## Requests

- [!] Q1 · M4-T2 · 2026-12-31
  - Request: Shall we turn on booking confirmation texts now?
  - Why: Every text message costs money once it is on.
  - Answers: Turn it on (a text goes out for every booking) | Later (we open without texts)
  - Caution: "Turn it on" sends real text messages and costs money.
```

Korean goals use `## 부탁` with `부탁` · `이유` · `방법` · `답` · `주의`; every other language uses the English names above. Table-style PLANs (`| M1a name | scope |`) and `### M2 name` headings are read too.

### insane-loop integration

If this goal's `LOOP.md` (the insane-loop journal) sits in the goal folder or up to two folders above it, the task board and the line above the prompt get one more line such as `루프 회차 3 · 검증 4/6 · 사다리 2단` (loop round, validation passed, ladder stage). Whatever the loop stopped to ask appears on the first screen under your turn or notes to check. Task board cards gain **접근 바꿔서 다시** (retry with a different approach, on doing cards) and **DoD 다시 판정** (re-check the definition of done, on done cards). A `LOOP.md` that belongs to another goal is not attached; without a readable one only the loop line is left out.

---

## Commands

| Command | What it does |
|---|---|
| `/playmaker` | Find the most recent goal folder under the current folder and open the board |
| `/playmaker <folder>` | Open the board for a specific goal folder |
| `/playmaker web [folder]` | Start the browser board (below) and print its address |

The command also returns a text summary, so it is useful where no pane can be drawn.

---

## Requirements

- [Claude Code](https://code.claude.com/docs/en/plugins/mods/overview) **v2.1.295+** (mods), in the terminal or the desktop app's Code tab
- The pane docks beside the transcript in `/tui fullscreen` at 110+ columns; otherwise it opens above the prompt. Opening by itself needs 144+ columns the first time; once you have opened it with `/playmaker`, 110 is enough
- Hosts that draw no panes (Paseo, `claude -p`, cloud sessions, the VS Code extension before 2.1.299) run mods but cannot show the pane. There `/playmaker` answers with a text summary, and `/playmaker web` serves the same board as a local web page (127.0.0.1 only, refreshes every 2 seconds, needs Node 22.18+). On a computer shared by several accounts, users of the other accounts can open that address and send answers too while the web board is running
- **Paseo:** playmaker notices it runs under Paseo, starts the web board when a goal is in progress and opens it as a Paseo browser tab (reusing the tab next time; drag it to a right split once). Answers go to the session that opened the board, or to the one that last started this goal with `/goal`; press **받는 곳** (recipient) to pick another one
- **Codex:** there is no pane, so the same board opens as a local web page. Ask Codex to open the board and it gives you the address; the answers you pick go to that Codex conversation. The board stays up while that conversation is open
- In the terminal, mouse clicks work in `/tui fullscreen`; otherwise press Ctrl+X then Tab to move into the pane and use arrows and Enter

### Works best with

| Plugin | What it adds |
|--------|--------------|
| `goaljaby` 0.12+ | Writes plain-language requests when it stops. 0.7+ writes the per-task checklist |
| `insane-loop` 0.6+ | Writes requests in the same format when the loop waits for a decision |

---

## License

MIT · [Disclaimer](DISCLAIMER.md)

---

<div align="center">

**Score with goaljaby. Read the game with playmaker.**

</div>
