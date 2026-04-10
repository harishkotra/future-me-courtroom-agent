export type PersonaKey = 'protector_1y' | 'operator_3y' | 'visionary_10y'

export interface CourtCase {
    dilemma: string
    verdict: string
    whyNow: string
    firstAction: string
    backupPlan: string
    confidence: number
    callbackQuestion: string
    createdAt: string
}

export interface UserMemory {
    values: string[]
    avoidances: string[]
    identity: string[]
    cases: CourtCase[]
}

export type CourtStore = Record<string, UserMemory>

export interface CourtroomResponse {
    caseSummary: string
    arguments: Record<PersonaKey, string>
    verdict: string
    whyNow: string
    firstAction: string
    backupPlan: string
    confidence: number
    callbackQuestion: string
    memoryUpdates: {
        values: string[]
        avoidances: string[]
        identity: string[]
    }
}

const DEFAULT_RESPONSE: CourtroomResponse = {
    caseSummary: 'Decision request',
    arguments: {
        protector_1y: 'Protect downside and preserve optionality for the next 12 months.',
        operator_3y: 'Choose the path you can execute consistently every week.',
        visionary_10y: 'Pick the identity-forming bet that compounds long term.',
    },
    verdict: 'Run a two-week experiment with daily measurable checkpoints.',
    whyNow: 'Delay creates decision debt and anxiety.',
    firstAction: 'Define one metric and block 15 minutes tomorrow to start.',
    backupPlan: 'If stalled for 2 days, switch to the lower-friction alternative.',
    confidence: 64,
    callbackQuestion: 'What metric are we tracking for 14 days?',
    memoryUpdates: {
        values: ['consistency'],
        avoidances: ['indefinite indecision'],
        identity: ['acts despite uncertainty'],
    },
}

function asStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) return []
    return value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
}

function asString(value: unknown, fallback: string): string {
    return typeof value === 'string' && value.trim().length > 0 ? value : fallback
}

function asNumber(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function ensureCourtroomResponse(value: unknown): CourtroomResponse {
    const record = value as Partial<CourtroomResponse> | undefined
    const args = (record?.arguments ?? {}) as Partial<Record<PersonaKey, string>>
    const updates = (record?.memoryUpdates ?? {}) as Partial<CourtroomResponse['memoryUpdates']>

    return {
        caseSummary: asString(record?.caseSummary, DEFAULT_RESPONSE.caseSummary),
        arguments: {
            protector_1y: asString(args.protector_1y, DEFAULT_RESPONSE.arguments.protector_1y),
            operator_3y: asString(args.operator_3y, DEFAULT_RESPONSE.arguments.operator_3y),
            visionary_10y: asString(args.visionary_10y, DEFAULT_RESPONSE.arguments.visionary_10y),
        },
        verdict: asString(record?.verdict, DEFAULT_RESPONSE.verdict),
        whyNow: asString(record?.whyNow, DEFAULT_RESPONSE.whyNow),
        firstAction: asString(record?.firstAction, DEFAULT_RESPONSE.firstAction),
        backupPlan: asString(record?.backupPlan, DEFAULT_RESPONSE.backupPlan),
        confidence: asNumber(record?.confidence, DEFAULT_RESPONSE.confidence),
        callbackQuestion: asString(record?.callbackQuestion, DEFAULT_RESPONSE.callbackQuestion),
        memoryUpdates: {
            values: asStringArray(updates.values),
            avoidances: asStringArray(updates.avoidances),
            identity: asStringArray(updates.identity),
        },
    }
}

function extractJsonObject(text: string): string | null {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start === -1 || end === -1 || end <= start) return null
    return text.slice(start, end + 1)
}

function parseJsonCandidate(text: string): unknown {
    try {
        return JSON.parse(text)
    } catch {
        const extracted = extractJsonObject(text)
        if (!extracted) {
            throw new Error('No JSON object found in model text')
        }
        return JSON.parse(extracted)
    }
}

export function parseCourtroomResponsePayload(data: unknown): CourtroomResponse {
    const record = data as {
        output_text?: string
        output?: Array<{
            content?: Array<{
                text?: string
                json?: unknown
            }>
        }>
    }

    if (typeof record.output_text === 'string' && record.output_text.trim().length > 0) {
        return ensureCourtroomResponse(parseJsonCandidate(record.output_text))
    }

    for (const item of record.output ?? []) {
        for (const part of item.content ?? []) {
            if (part.json && typeof part.json === 'object') {
                return ensureCourtroomResponse(part.json)
            }
            if (typeof part.text === 'string' && part.text.trim().length > 0) {
                return ensureCourtroomResponse(parseJsonCandidate(part.text))
            }
        }
    }

    throw new Error('Model returned no parseable JSON content')
}

export function clampConfidence(value: number): number {
    if (!Number.isFinite(value)) return 65
    return Math.max(0, Math.min(100, Math.round(value)))
}

export function formatCourtroomMessage(payload: CourtroomResponse): string {
    return [
        'FUTURE-ME COURTROOM',
        '',
        `Case: ${payload.caseSummary}`,
        '',
        'Arguments:',
        `- 1Y Protector: ${payload.arguments.protector_1y}`,
        `- 3Y Operator: ${payload.arguments.operator_3y}`,
        `- 10Y Visionary: ${payload.arguments.visionary_10y}`,
        '',
        `Verdict: ${payload.verdict}`,
        `Why now: ${payload.whyNow}`,
        `First move (15m): ${payload.firstAction}`,
        `Fallback: ${payload.backupPlan}`,
        `Confidence: ${clampConfidence(payload.confidence)}/100`,
        '',
        `Reply with evidence, appeal, or done. ${payload.callbackQuestion}`,
    ].join('\n')
}

export function deterministicFallback(input: string, memory: UserMemory): CourtroomResponse {
    const summary = input.slice(0, 180)
    const lastVerdict = memory.cases.at(-1)?.verdict

    return {
        caseSummary: summary,
        arguments: {
            protector_1y:
                'Protect runway and reduce downside. Choose the option that preserves cash, health, and optionality this quarter.',
            operator_3y:
                'Optimize for repeatable execution. Pick the path that can be sustained weekly, not just started strongly.',
            visionary_10y:
                'Bet on identity compounding. Prefer the choice that makes you the person who can win bigger games later.',
        },
        verdict: lastVerdict
            ? `Use this tie-breaker: keep "${lastVerdict}" as baseline, then test one higher-upside variant for 14 days.`
            : 'Run a two-week experiment on the higher-upside option, with one measurable checkpoint every day.',
        whyNow: 'Delay compounds anxiety and decision fatigue. A short, time-boxed test reveals signal quickly.',
        firstAction:
            'Define one metric, schedule tomorrow’s first 15-minute block, and send a commitment text to yourself.',
        backupPlan: 'If you miss two days in a row, switch to the lower-friction option immediately.',
        confidence: 64,
        callbackQuestion: 'What exact metric should we track for 14 days?',
        memoryUpdates: {
            values: ['consistency', 'long-term upside'],
            avoidances: ['indefinite indecision'],
            identity: ['acts on incomplete information'],
        },
    }
}

export function mergeUnique(base: string[], incoming: string[]): string[] {
    const existing = new Set(base.map((item) => item.toLowerCase()))
    const merged = [...base]

    for (const item of incoming) {
        const normalized = item.toLowerCase()
        if (!existing.has(normalized)) {
            existing.add(normalized)
            merged.push(item)
        }
    }

    return merged.slice(-20)
}

export function normalizeText(value: string): string {
    return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

export class EchoGuard {
    private readonly messages = new Map<string, { text: string; at: number }[]>()

    track(sender: string, text: string) {
        this.prune()
        const entries = this.messages.get(sender) ?? []
        entries.push({ text: normalizeText(text), at: Date.now() })
        this.messages.set(sender, entries.slice(-40))
    }

    isRecentEcho(sender: string, text: string): boolean {
        this.prune()
        const entries = this.messages.get(sender)
        if (!entries || entries.length === 0) return false
        const normalized = normalizeText(text)
        return entries.some((entry) => entry.text === normalized)
    }

    private prune() {
        const cutoff = Date.now() - 12 * 60 * 60 * 1000
        for (const [sender, entries] of this.messages.entries()) {
            const keep = entries.filter((entry) => entry.at >= cutoff)
            if (keep.length > 0) {
                this.messages.set(sender, keep)
            } else {
                this.messages.delete(sender)
            }
        }
    }
}
