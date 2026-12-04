import { GoogleGenAI } from '@google/genai'
import { SAMPLE_RATE, base64ToBytes, decodeToSamples, encodeWav } from './audioUtils'
import type { Settings } from '../types'

export const MAX_RETRIES = 3

/** 주소에 ?mock 을 붙이면 API 호출 없이 테스트 톤을 생성한다 (UI·병합 점검용). */
export const MOCK_MODE = new URLSearchParams(location.search).has('mock')

let cached: { key: string; client: GoogleGenAI } | null = null
function getClient(apiKey: string): GoogleGenAI {
  if (cached?.key !== apiKey) {
    cached = { key: apiKey, client: new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } }) }
  }
  return cached.client
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('중지됨', 'AbortError'))
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(t)
      reject(new DOMException('중지됨', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export function isAbort(e: unknown, signal?: AbortSignal): boolean {
  return !!signal?.aborted || (e instanceof Error && /abort/i.test(e.name))
}

interface ErrorInfo {
  status?: number
  message: string
  retryable: boolean
  /** 서버가 알려준 재시도 대기 시간(ms) */
  retryAfterMs?: number
}

export function describeError(e: unknown): ErrorInfo {
  const err = e as { status?: number; statusCode?: number; message?: string }
  const raw = err?.message ?? String(e)
  let status = err?.status ?? err?.statusCode
  if (!status) {
    const m = raw.match(/\b(4\d\d|5\d\d)\b/)
    if (m) status = Number(m[1])
  }
  const rateLimited = status === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(raw)
  const network = !status && /fetch|network|timeout|connection|ECONN/i.test(raw)
  const server = !!status && status >= 500
  const retry = raw.match(/retry in ([\d.]+)\s*s/i)

  let message = raw.length > 220 ? raw.slice(0, 220) + '…' : raw
  if (rateLimited) message = '요청 한도 초과(429). 호출 간격을 늘리거나 잠시 후 다시 시도하세요.'
  else if (status === 400 && /API key/i.test(raw)) message = 'API Key가 올바르지 않습니다.'
  else if (status === 401 || status === 403) message = `인증 오류(${status}). API Key와 권한을 확인하세요.`
  else if (status === 404) message = '모델을 찾을 수 없습니다(404). 모델 선택을 확인하세요.'
  else if (network) message = '네트워크 오류. 연결 상태를 확인하세요.'
  else if (server) message = `서버 일시 오류(${status}).`

  return {
    status,
    message,
    retryable: rateLimited || network || server,
    retryAfterMs: retry ? Math.ceil(Number(retry[1]) * 1000) : undefined,
  }
}

/** 지수 백오프 대기 시간: 4초 → 8초 → 16초 (+지터), 서버 힌트가 있으면 그 값을 우선 */
export function backoffMs(attempt: number, info: ErrorInfo): number {
  const base = 4000 * 2 ** attempt + Math.random() * 1000
  return Math.min(90_000, Math.max(base, (info.retryAfterMs ?? 0) + 500))
}

function mockSamples(text: string): Float32Array {
  const seconds = Math.min(4, 0.8 + text.length / 400)
  const n = Math.round(seconds * SAMPLE_RATE)
  const out = new Float32Array(n)
  const freq = 220 + (text.length % 7) * 40
  for (let i = 0; i < n; i++) {
    const env = Math.min(1, i / 2400, (n - i) / 2400)
    out[i] = Math.sin((2 * Math.PI * freq * i) / SAMPLE_RATE) * 0.25 * env
  }
  return out
}

type SamplingKey = 'temperature' | 'seed'

/**
 * 청크 하나를 음성으로 변환해 24kHz 모노 샘플로 돌려준다.
 * 일관성 장치: 모든 호출에 동일한 voice · style 지시문 · temperature · seed 를 주입하고,
 * 이전 대화 맥락 없이(매번 독립 요청) 호출한다.
 */
export async function synthesizeChunk(
  apiKey: string,
  text: string,
  s: Settings,
  signal: AbortSignal,
): Promise<Float32Array> {
  if (MOCK_MODE) {
    await sleep(700, signal)
    return mockSamples(text)
  }
  const client = getClient(apiKey)
  const drop = new Set<SamplingKey>()

  for (;;) {
    const style = s.style.trim()
    const params = {
      model: s.model,
      input: [
        {
          type: 'text',
          text,
          ...(style ? { annotations: [{ type: 'speech_metadata', style }] } : {}),
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [{ voice: s.voice }],
        ...(drop.has('temperature') ? {} : { temperature: s.temperature }),
        ...(drop.has('seed') ? {} : { seed: s.seed }),
      },
      store: false,
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const interaction: any = await client.interactions.create(params as any, { signal })
      const audio = interaction?.output_audio
      if (!audio?.data) throw new Error('응답에 오디오가 없습니다. 대본 내용이나 모델 설정을 확인하세요.')
      return await decodeToSamples(base64ToBytes(audio.data), audio.mime_type, audio.sample_rate)
    } catch (e) {
      // 모델이 temperature/seed 파라미터를 받지 않는 경우 해당 항목만 빼고 한 번 더 시도
      const msg = e instanceof Error ? e.message : String(e)
      const status = (e as { status?: number })?.status
      const rejected = (['temperature', 'seed'] as const).find((k) => !drop.has(k) && new RegExp(k, 'i').test(msg))
      if (status === 400 && rejected) {
        drop.add(rejected)
        continue
      }
      throw e
    }
  }
}

/** 글 설명으로 전용 목소리를 만들어 Google 쪽에 저장하고, 재사용할 수 있는 ID를 돌려준다. */
export async function createCustomVoice(
  apiKey: string,
  opts: { model: string; name: string; description: string; baseVoice?: string },
): Promise<{ id: string; sampleUrl?: string }> {
  if (MOCK_MODE) {
    await sleep(800)
    return { id: `voice_mock_${Date.now().toString(36)}`, sampleUrl: URL.createObjectURL(encodeWav(mockSamples(opts.description))) }
  }
  const body = {
    store: true,
    voice: {
      model: opts.model,
      type: 'prompted',
      display_name: opts.name,
      language_code: 'ko-KR',
      prompted: { input: opts.description, ...(opts.baseVoice ? { base_voice: opts.baseVoice } : {}) },
    },
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const voice: any = await getClient(apiKey).voices.create(body as any)
  if (!voice?.id) throw new Error('목소리 ID가 반환되지 않았습니다.')
  let sampleUrl: string | undefined
  if (voice.sample_audio?.data) {
    try {
      const samples = await decodeToSamples(base64ToBytes(voice.sample_audio.data), voice.sample_audio.mime_type)
      sampleUrl = URL.createObjectURL(encodeWav(samples))
    } catch {
      /* 샘플 재생은 부가 기능이므로 실패해도 목소리 생성은 성공으로 본다 */
    }
  }
  return { id: voice.id, sampleUrl }
}

export async function deleteCustomVoice(apiKey: string, id: string): Promise<void> {
  if (MOCK_MODE || id.startsWith('voice_mock_')) return
  await getClient(apiKey).voices.delete(id)
}
