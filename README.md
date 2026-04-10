# Future-Me Courtroom Agent

Text your dilemma, and three versions of your future self argue the case and force a verdict.

This is a standalone iMessage-native agent that leverages [@photon-ai/imessage-kit](https://github.com/photon-hq/imessage-kit) without modifying Photon’s codebase.

<img width="698" height="1086" alt="future-me-courtroom-agent" src="https://github.com/user-attachments/assets/7c2ec47a-8dba-42c4-8c80-ef80e45cc18e" />

## Why This Project
- Personal utility: turns vague dilemmas into concrete action.
- Conversation-native: built fully around iMessage, no dashboard required.
- Memorable framing: 1Y Protector, 3Y Operator, 10Y Visionary.

## Features
- Multi-persona decision courtroom with forced verdict.
- Persistent per-chat memory in local JSON.
- `appeal`, `done`, `blocked` command flow.
- Automatic follow-up nudges via Photon scheduler.
- Attachment evidence mode (files become reasoning constraints).
- Natural-language reminders (`remind me tomorrow 9am to ...`).
- Optional thread allowlist (`COURT_ALLOWED_CHAT_IDS`).

## Tech Stack
- Runtime: Bun + TypeScript
- iMessage integration: `@photon-ai/imessage-kit`
- LLM: OpenAI Responses API (`OPENAI_API_KEY`)
- Scheduling: Photon `MessageScheduler` + `Reminders`
- Formatting/linting: Biome
- Tests: Bun test runner

## Architecture
```mermaid
flowchart TD
    A["Incoming iMessage"] --> B["Photon watcher (startWatching)"]
    B --> C["Inbound dedupe + echo guard"]
    C --> D["Command router"]
    D -->|"help/status/done/blocked/reset"| E["Immediate reply"]
    D -->|"remind me ..."| F["Photon Reminders"]
    D -->|"dilemma/evidence/appeal"| G["LLM Decision Engine"]
    G --> H["Courtroom response formatter"]
    H --> I["sdk.send(chatId, text)"]
    G --> J["Local memory store (JSON)"]
    G --> K["Photon MessageScheduler (nudge)"]
```

## Project Structure
```text
future-me-courtroom-agent/
├── src/
│   ├── main.ts          # runtime, watcher, command routing
│   ├── courtroom.ts     # core domain logic + parsing
│   └── env.ts           # .env loading and parsing
├── tests/
│   └── courtroom.test.ts
├── package.json
├── tsconfig.json
├── biome.json
└── README.md
```

## Setup
### 1) Install
```bash
cd future-me-courtroom-agent
npm install
```

### 2) Configure `.env`
```env
OPENAI_API_KEY=...
OPENAI_MODEL=gpt-4o-mini
COURT_DATABASE_PATH=/Users/<you>/Library/Messages/chat.db
COURT_MEMORY_PATH=.future-me-courtroom-memory.json
COURT_ENABLE_NUDGES=true
COURT_NUDGE_MINUTES=180
COURT_ALLOWED_CHAT_IDS=
```

`COURT_ALLOWED_CHAT_IDS` is optional and comma-separated. If set, only those chat IDs are processed.

### 3) macOS permissions
Grant Full Disk Access to your terminal/IDE app:
- System Settings → Privacy & Security → Full Disk Access.

### 4) Run
```bash
bun run dev
```

## Commands
- `help`
- `status`
- `appeal`
- `done`
- `blocked`
- `reset`
- `remind me <time> to <message>`
- `remind <time>: <message>`
- `reminders`

## Code Snippets
### Watcher + command loop
```ts
await sdk.startWatching({
  onDirectMessage: async (msg) => {
    if (msg.isFromMe) return
    await handleCourtMessage(msg)
  },
  onError: (error) => {
    console.error('[Watcher error]', error.message)
  },
})
```

### Structured courtroom output
```ts
const verdictMessage = formatCourtroomMessage(response)
await sendTrackedMessage(replyTarget, verdictMessage)
```

### Natural-language reminder
```ts
const reminderId = reminders.at('tomorrow 9am', replyTarget, 'Ship the landing page')
```

## Testing & Quality
```bash
npm run lint
npm run type-check
npm run test
```

## Edge Cases Covered
- Duplicate inbound events (GUID + text-window dedupe).
- Echo suppression for reflected outbound text.
- Empty LLM payload parsing with fallback handling.
- Attachment-only evidence input flow.
- Reminder parse failures with user-safe recovery message.

## Forking & Contributing
### How to fork
1. Fork this repository on GitHub.
2. Clone your fork.
3. Create a feature branch.
4. Add tests for behavior changes.
5. Open a PR with reproducible steps and sample conversation.

### Contribution checklist
- Keep changes in `src/` and add/adjust tests in `tests/`.
- Run `npm run lint && npm run type-check && npm run test` before PR.
- For behavioral changes, include at least one iMessage transcript snippet.

## Roadmap / Feature Ideas
- Multi-party jury mode (group chat debates).
- Confidence calibration with historical verdict outcomes.
- Weekly digest export (verdicts, win-rate, blocked patterns).
- Attachment ingestion with OCR/audio transcription layer.
- Tool-augmented evidence lookup (calendar, tasks, docs).
- Adaptive persona weighting based on user outcomes.

## Photon Features You Can Leverage Further
- `listChats()` to build a setup CLI for selecting allowlisted threads.
- `getMessages()` to bootstrap long-term memory from existing history.
- `sendFiles()` to deliver weekly courtroom report artifacts.
- Plugins (`loggerPlugin`, custom plugins) for observability/analytics.
