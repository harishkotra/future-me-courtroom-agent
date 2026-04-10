import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { IMessageSDK, type Message, MessageScheduler, Reminders } from '@photon-ai/imessage-kit'
import {
    type CourtCase,
    type CourtStore,
    type CourtroomResponse,
    EchoGuard,
    type UserMemory,
    clampConfidence,
    deterministicFallback,
    formatCourtroomMessage,
    mergeUnique,
    parseCourtroomResponsePayload,
} from './courtroom'
import { envValue, loadRuntimeEnv } from './env'

const loadedEnvPath = await loadRuntimeEnv()

const MODEL = envValue('OPENAI_MODEL') ?? 'gpt-4o-mini'
const OPENAI_API_KEY = envValue('OPENAI_API_KEY')
const COURT_DATABASE_PATH = envValue('COURT_DATABASE_PATH')
const COURT_ENABLE_NUDGES = (envValue('COURT_ENABLE_NUDGES') ?? 'true').toLowerCase() === 'true'
const COURT_INCLUDE_OWN_MESSAGES = (envValue('COURT_INCLUDE_OWN_MESSAGES') ?? 'true').toLowerCase() === 'true'
const COURT_NUDGE_MINUTES = Number.parseInt(envValue('COURT_NUDGE_MINUTES') ?? '180', 10)
const COURT_ALLOWED_CHAT_IDS = (envValue('COURT_ALLOWED_CHAT_IDS') ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
const COURT_MEMORY_PATH = path.resolve(
    process.cwd(),
    envValue('COURT_MEMORY_PATH') ?? '.future-me-courtroom-memory.json'
)

const sdk = new IMessageSDK({
    debug: false,
    watcher: {
        excludeOwnMessages: !COURT_INCLUDE_OWN_MESSAGES,
    },
    ...(COURT_DATABASE_PATH ? { databasePath: COURT_DATABASE_PATH } : {}),
})

const scheduler = COURT_ENABLE_NUDGES ? new MessageScheduler(sdk, { debug: false }) : null
const reminders = new Reminders(sdk)
const echoGuard = new EchoGuard()
const processedIncoming = new Map<string, number>()
const recentInboundTextByChat = new Map<string, { text: string; at: number }[]>()

let store: CourtStore = {}

function markProcessed(guid: string) {
    processedIncoming.set(guid, Date.now())
}

function alreadyProcessed(guid: string): boolean {
    const now = Date.now()
    const ttl = 10 * 60 * 1000

    for (const [key, at] of processedIncoming.entries()) {
        if (now - at > ttl) {
            processedIncoming.delete(key)
        }
    }

    return processedIncoming.has(guid)
}

function normalizeText(value: string): string {
    return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

function isDuplicateInboundText(chatKey: string, text: string): boolean {
    const now = Date.now()
    const ttlMs = 30 * 1000
    const cutoff = now - ttlMs
    const normalized = normalizeText(text)

    const existing = recentInboundTextByChat.get(chatKey) ?? []
    const pruned = existing.filter((entry) => entry.at >= cutoff)

    const duplicate = pruned.some((entry) => entry.text === normalized)
    pruned.push({ text: normalized, at: now })
    recentInboundTextByChat.set(chatKey, pruned.slice(-20))

    return duplicate
}

function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes < 1) return 'unknown size'
    if (bytes < 1024) return `${bytes}B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
}

function summarizeAttachments(msg: Message): string[] {
    return msg.attachments.map((attachment) => {
        const type = attachment.mimeType || 'unknown'
        return `${attachment.filename} (${type}, ${formatBytes(attachment.size)})`
    })
}

function parseReminderCommand(text: string): { expression: string; message: string } | null {
    const toPattern = /^remind me (.+?) to (.+)$/i
    const colonPattern = /^remind (.+?)\s*:\s*(.+)$/i

    const toMatch = text.match(toPattern)
    if (toMatch?.[1] && toMatch[2]) {
        return { expression: toMatch[1].trim(), message: toMatch[2].trim() }
    }

    const colonMatch = text.match(colonPattern)
    if (colonMatch?.[1] && colonMatch[2]) {
        return { expression: colonMatch[1].trim(), message: colonMatch[2].trim() }
    }

    return null
}

function isDurationExpression(expression: string): boolean {
    const normalized = expression.toLowerCase().trim()
    const withoutIn = normalized.startsWith('in ') ? normalized.slice(3).trim() : normalized

    return /^(an?\s+)?\d*\s*(seconds?|minutes?|hours?|days?|weeks?)$/.test(withoutIn)
}

async function loadStore() {
    try {
        const raw = await readFile(COURT_MEMORY_PATH, 'utf8')
        store = JSON.parse(raw) as CourtStore
    } catch {
        store = {}
    }
}

async function saveStore() {
    await writeFile(COURT_MEMORY_PATH, JSON.stringify(store, null, 2), 'utf8')
}

function getMemory(sender: string): UserMemory {
    if (!store[sender]) {
        store[sender] = { values: [], avoidances: [], identity: [], cases: [] }
    }
    return store[sender]
}

async function sendTrackedMessage(to: string, text: string) {
    await sdk.send(to, text)
    echoGuard.track(to, text)
}

async function callCourtroomLLM(input: string, memory: UserMemory): Promise<CourtroomResponse> {
    if (!OPENAI_API_KEY) {
        return deterministicFallback(input, memory)
    }

    const schema = {
        type: 'object',
        properties: {
            caseSummary: { type: 'string' },
            arguments: {
                type: 'object',
                properties: {
                    protector_1y: { type: 'string' },
                    operator_3y: { type: 'string' },
                    visionary_10y: { type: 'string' },
                },
                required: ['protector_1y', 'operator_3y', 'visionary_10y'],
                additionalProperties: false,
            },
            verdict: { type: 'string' },
            whyNow: { type: 'string' },
            firstAction: { type: 'string' },
            backupPlan: { type: 'string' },
            confidence: { type: 'number' },
            callbackQuestion: { type: 'string' },
            memoryUpdates: {
                type: 'object',
                properties: {
                    values: { type: 'array', items: { type: 'string' } },
                    avoidances: { type: 'array', items: { type: 'string' } },
                    identity: { type: 'array', items: { type: 'string' } },
                },
                required: ['values', 'avoidances', 'identity'],
                additionalProperties: false,
            },
        },
        required: [
            'caseSummary',
            'arguments',
            'verdict',
            'whyNow',
            'firstAction',
            'backupPlan',
            'confidence',
            'callbackQuestion',
            'memoryUpdates',
        ],
        additionalProperties: false,
    }

    const response = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
            model: MODEL,
            input: [
                {
                    role: 'system',
                    content: [
                        {
                            type: 'input_text',
                            text: 'You are Future-Me Courtroom. Roleplay three future selves (1Y Protector, 3Y Operator, 10Y Visionary), then force one verdict with a <=15 minute first action. Return only JSON matching schema.',
                        },
                    ],
                },
                {
                    role: 'user',
                    content: [{ type: 'input_text', text: JSON.stringify({ dilemma: input, memory }) }],
                },
            ],
            text: {
                format: {
                    type: 'json_schema',
                    name: 'future_me_courtroom',
                    schema,
                    strict: true,
                },
            },
        }),
    })

    if (!response.ok) {
        const body = await response.text()
        throw new Error(`OpenAI call failed with status ${response.status}: ${body.slice(0, 400)}`)
    }

    const payload = (await response.json()) as unknown
    return parseCourtroomResponsePayload(payload)
}

async function handleCourtMessage(msg: Message) {
    const text = msg.text?.trim() ?? ''
    const attachmentSummaries = summarizeAttachments(msg)
    const hasAttachments = attachmentSummaries.length > 0
    if (!text && !hasAttachments) return

    if (alreadyProcessed(msg.guid)) return
    markProcessed(msg.guid)

    const sender = msg.sender
    const chatKey = msg.chatId || sender
    const replyTarget = sender

    if (COURT_ALLOWED_CHAT_IDS.length > 0 && !COURT_ALLOWED_CHAT_IDS.includes(chatKey)) {
        return
    }

    if (text && isDuplicateInboundText(chatKey, text)) return

    if (echoGuard.isRecentEcho(chatKey, text)) return
    if (text.startsWith('FUTURE-ME COURTROOM')) return

    const memory = getMemory(chatKey)
    const lower = text.toLowerCase()

    if (lower === 'help') {
        await sendTrackedMessage(
            replyTarget,
            'Future-Me Courtroom is live.\n\nText any dilemma. I will make 3 future-you arguments and force a verdict.\n\nCommands: help, status, reset, appeal, done, blocked.'
        )
        echoGuard.track(chatKey, 'Future-Me Courtroom is live.')
        return
    }

    if (lower === 'reset') {
        store[chatKey] = { values: [], avoidances: [], identity: [], cases: [] }
        await saveStore()
        await sendTrackedMessage(replyTarget, 'Court memory cleared for this thread.')
        echoGuard.track(chatKey, 'Court memory cleared for this thread.')
        return
    }

    if (lower === 'status') {
        const last = memory.cases.at(-1)
        if (!last) {
            await sendTrackedMessage(replyTarget, 'No case history yet. Text a dilemma to open your first case.')
            echoGuard.track(chatKey, 'No case history yet. Text a dilemma to open your first case.')
            return
        }

        const statusMessage = [
            `Cases on record: ${memory.cases.length}`,
            `Last verdict: ${last.verdict}`,
            `Current values: ${memory.values.join(', ') || 'none yet'}`,
            `Avoiding: ${memory.avoidances.join(', ') || 'none yet'}`,
        ].join('\n')
        await sendTrackedMessage(replyTarget, statusMessage)
        echoGuard.track(chatKey, statusMessage)
        return
    }

    if (lower === 'done') {
        const last = memory.cases.at(-1)
        if (!last) {
            await sendTrackedMessage(replyTarget, 'No active case to close. Text a dilemma first.')
            echoGuard.track(chatKey, 'No active case to close. Text a dilemma first.')
            return
        }
        const doneMessage = `Case closed. Logged win against: ${last.firstAction}\nNext: text your next dilemma when ready.`
        await sendTrackedMessage(replyTarget, doneMessage)
        echoGuard.track(chatKey, doneMessage)
        return
    }

    if (lower === 'blocked') {
        const last = memory.cases.at(-1)
        if (!last) {
            await sendTrackedMessage(replyTarget, 'No active case found. Text your current dilemma.')
            echoGuard.track(chatKey, 'No active case found. Text your current dilemma.')
            return
        }
        const blockedMessage = `Unblock protocol:\n1) Shrink action to 5 minutes\n2) Remove one dependency\n3) Restart now\n\nOriginal action: ${last.firstAction}`
        await sendTrackedMessage(replyTarget, blockedMessage)
        echoGuard.track(chatKey, blockedMessage)
        return
    }

    if (lower === 'appeal' && !memory.cases.at(-1)) {
        await sendTrackedMessage(replyTarget, 'No previous verdict to appeal. Text a dilemma first.')
        echoGuard.track(chatKey, 'No previous verdict to appeal. Text a dilemma first.')
        return
    }

    const reminderCommand = parseReminderCommand(text)
    if (reminderCommand) {
        try {
            const useDuration = isDurationExpression(reminderCommand.expression)
            const reminderId = useDuration
                ? reminders.in(reminderCommand.expression.replace(/^in\s+/i, ''), replyTarget, reminderCommand.message)
                : reminders.at(reminderCommand.expression, replyTarget, reminderCommand.message)
            const reminderAck = `Reminder set (${reminderId}). I will ping you ${reminderCommand.expression}.`
            await sendTrackedMessage(replyTarget, reminderAck)
            echoGuard.track(chatKey, reminderAck)
        } catch (error) {
            const reminderError = `Could not parse reminder time "${reminderCommand.expression}". Try: "remind me tomorrow 9am to ship".`
            await sendTrackedMessage(replyTarget, reminderError)
            echoGuard.track(chatKey, reminderError)
            console.error('[Courtroom] Reminder parse failed:', error)
        }
        return
    }

    if (lower === 'reminders') {
        const active = reminders
            .list()
            .filter((reminder) => reminder.to === replyTarget)
            .slice(-8)

        if (active.length === 0) {
            const none = 'No active reminders for this chat.'
            await sendTrackedMessage(replyTarget, none)
            echoGuard.track(chatKey, none)
            return
        }

        const list = [
            `Active reminders: ${active.length}`,
            ...active.map(
                (reminder) => `- ${reminder.id} at ${reminder.scheduledFor.toLocaleString()}: ${reminder.message}`
            ),
        ].join('\n')
        await sendTrackedMessage(replyTarget, list)
        echoGuard.track(chatKey, list)
        return
    }

    if (!text && hasAttachments && memory.cases.length === 0) {
        const ask = `I got ${attachmentSummaries.length} evidence file(s):\n- ${attachmentSummaries.join('\n- ')}\n\nNow text your dilemma so the court can rule with this evidence.`
        await sendTrackedMessage(replyTarget, ask)
        echoGuard.track(chatKey, ask)
        return
    }

    const lastCase = memory.cases.at(-1)
    const attachmentBlock = hasAttachments
        ? `\n\nEVIDENCE ATTACHMENTS:\n- ${attachmentSummaries.join('\n- ')}\nUse these as factual constraints in your reasoning.`
        : ''
    const promptInput =
        lower === 'appeal' && lastCase
            ? `APPEAL REQUEST\nOriginal dilemma: ${lastCase.dilemma}\nOriginal verdict: ${lastCase.verdict}\nPlease re-argue and only change verdict if justified.${attachmentBlock}`
            : `${text || 'User supplied evidence and wants a reassessment of their active case.'}${attachmentBlock}`

    let response: CourtroomResponse
    try {
        response = await callCourtroomLLM(promptInput, memory)
    } catch (error) {
        console.error('[Courtroom] LLM failed, using fallback:', error)
        response = deterministicFallback(promptInput, memory)
    }

    const newCase: CourtCase = {
        dilemma: response.caseSummary,
        verdict: response.verdict,
        whyNow: response.whyNow,
        firstAction: response.firstAction,
        backupPlan: response.backupPlan,
        confidence: clampConfidence(response.confidence),
        callbackQuestion: response.callbackQuestion,
        createdAt: new Date().toISOString(),
    }

    memory.cases.push(newCase)
    memory.cases = memory.cases.slice(-25)
    memory.values = mergeUnique(memory.values, response.memoryUpdates.values)
    memory.avoidances = mergeUnique(memory.avoidances, response.memoryUpdates.avoidances)
    memory.identity = mergeUnique(memory.identity, response.memoryUpdates.identity)

    await saveStore()

    const verdictMessage = formatCourtroomMessage(response)
    await sendTrackedMessage(replyTarget, verdictMessage)
    echoGuard.track(chatKey, verdictMessage)

    if (scheduler) {
        const nudgeMessage = `Court check-in: did you do this?\n${newCase.firstAction}\nReply "done" or "blocked".`
        scheduler.schedule({
            id: `court-nudge-${chatKey}-${Date.now()}`,
            to: replyTarget,
            content: nudgeMessage,
            sendAt: new Date(Date.now() + Math.max(5, COURT_NUDGE_MINUTES) * 60 * 1000),
        })
        echoGuard.track(chatKey, nudgeMessage)
    }
}

await loadStore()

await sdk.startWatching({
    onDirectMessage: async (msg) => {
        if (msg.isFromMe && !COURT_INCLUDE_OWN_MESSAGES) return
        try {
            await handleCourtMessage(msg)
        } catch (error) {
            console.error('[Courtroom] handleCourtMessage failed:', error)
        }
    },
    onError: (error) => {
        console.error('[Watcher error]', error.message)
    },
})

console.log('Future-Me Courtroom (standalone) is running.')
console.log('Commands: help | status | reset | appeal | done | blocked')
console.log('Extras: remind me <time> to <message> | remind <time>: <message> | reminders')
console.log(`Loaded .env: ${loadedEnvPath ?? 'not found (using process env only)'}`)
console.log(`Memory file: ${COURT_MEMORY_PATH}`)
console.log(`Database path: ${COURT_DATABASE_PATH ?? '/Users/<you>/Library/Messages/chat.db (default)'}`)
console.log(`Model: ${MODEL}${OPENAI_API_KEY ? '' : ' (fallback mode without OPENAI_API_KEY)'}`)
console.log(`Allowlist: ${COURT_ALLOWED_CHAT_IDS.length > 0 ? COURT_ALLOWED_CHAT_IDS.join(', ') : 'off'}`)
console.log(`Include own messages: ${COURT_INCLUDE_OWN_MESSAGES ? 'on' : 'off'}`)

process.on('SIGINT', async () => {
    reminders.destroy()
    scheduler?.destroy()
    await sdk.stopWatching()
    await sdk.close()
    process.exit(0)
})
