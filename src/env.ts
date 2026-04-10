import { readFile } from 'node:fs/promises'
import path from 'node:path'

export function envValue(key: string): string | undefined {
    const value = process.env[key]?.trim()
    return value ? value : undefined
}

export function parseDotenv(content: string): Record<string, string> {
    const result: Record<string, string> = {}

    for (const rawLine of content.split('\n')) {
        const line = rawLine.trim()
        if (!line || line.startsWith('#')) continue

        const eqIndex = line.indexOf('=')
        if (eqIndex <= 0) continue

        const key = line.slice(0, eqIndex).trim()
        let value = line.slice(eqIndex + 1).trim()

        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1)
        }

        result[key] = value
    }

    return result
}

export async function loadRuntimeEnv(): Promise<string | null> {
    const explicitPath = envValue('COURT_ENV_PATH')

    const candidates = [explicitPath, path.join(process.cwd(), '.env'), path.join(process.cwd(), '..', '.env')].filter(
        (candidate): candidate is string => Boolean(candidate)
    )

    for (const candidate of candidates) {
        try {
            const raw = await readFile(candidate, 'utf8')
            const parsed = parseDotenv(raw)

            for (const [key, value] of Object.entries(parsed)) {
                if (process.env[key] === undefined) {
                    process.env[key] = value
                }
            }

            return candidate
        } catch {
            // Try next candidate.
        }
    }

    return null
}
