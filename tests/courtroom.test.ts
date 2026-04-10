import { describe, expect, test } from 'bun:test'
import { EchoGuard, parseCourtroomResponsePayload } from '../src/courtroom'

describe('parseCourtroomResponsePayload', () => {
    test('parses output_text payload', () => {
        const payload = {
            output_text: JSON.stringify({
                caseSummary: 'Test case',
                arguments: {
                    protector_1y: 'A',
                    operator_3y: 'B',
                    visionary_10y: 'C',
                },
                verdict: 'Go',
                whyNow: 'Now',
                firstAction: 'Do x',
                backupPlan: 'Do y',
                confidence: 80,
                callbackQuestion: 'Next?',
                memoryUpdates: {
                    values: ['focus'],
                    avoidances: ['delay'],
                    identity: ['executor'],
                },
            }),
        }

        const result = parseCourtroomResponsePayload(payload)
        expect(result.verdict).toBe('Go')
        expect(result.memoryUpdates.values).toEqual(['focus'])
    })

    test('parses output content text with wrapped json', () => {
        const payload = {
            output: [
                {
                    content: [
                        {
                            text: '```json\\n{"caseSummary":"x"}\\n```',
                        },
                    ],
                },
            ],
        }

        const result = parseCourtroomResponsePayload(payload)
        expect(result.caseSummary).toBe('x')
        expect(result.verdict.length).toBeGreaterThan(0)
    })
})

describe('EchoGuard', () => {
    test('detects recent echo for sender', () => {
        const guard = new EchoGuard()
        guard.track('alice', 'Hello World')

        expect(guard.isRecentEcho('alice', 'hello    world')).toBeTrue()
        expect(guard.isRecentEcho('alice', 'different text')).toBeFalse()
        expect(guard.isRecentEcho('bob', 'hello world')).toBeFalse()
    })
})
