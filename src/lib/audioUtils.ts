/** 모든 오디오는 24kHz 모노로 통일해 다룬다 (Gemini TTS 기본 출력 포맷). */
export const SAMPLE_RATE = 24000

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

function isRiff(bytes: Uint8Array): boolean {
  return bytes.length > 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
}

function pcm16ToFloat(view: DataView, offset: number, byteLength: number, channels = 1): Float32Array {
  const frames = Math.floor(byteLength / 2 / channels)
  const out = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    let sum = 0
    for (let c = 0; c < channels; c++) sum += view.getInt16(offset + (i * channels + c) * 2, true)
    out[i] = sum / channels / 32768
  }
  return out
}

/** 선형 보간 리샘플 (샘플레이트가 24kHz가 아닐 때의 대비책) */
function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input
  const length = Math.round((input.length * to) / from)
  const out = new Float32Array(length)
  const ratio = from / to
  for (let i = 0; i < length; i++) {
    const pos = i * ratio
    const i0 = Math.floor(pos)
    const i1 = Math.min(i0 + 1, input.length - 1)
    out[i] = input[i0] + (input[i1] - input[i0]) * (pos - i0)
  }
  return out
}

/** Web Audio 디코딩이 실패했을 때 쓰는 수동 WAV(PCM16) 파서 */
function parseWavManually(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let pos = 12
  let channels = 1
  let rate = SAMPLE_RATE
  while (pos + 8 <= bytes.length) {
    const id = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3])
    const size = view.getUint32(pos + 4, true)
    if (id === 'fmt ') {
      channels = view.getUint16(pos + 10, true)
      rate = view.getUint32(pos + 12, true)
    } else if (id === 'data') {
      const len = Math.min(size, bytes.length - pos - 8)
      return resample(pcm16ToFloat(view, pos + 8, len, channels), rate, SAMPLE_RATE)
    }
    pos += 8 + size + (size % 2)
  }
  throw new Error('WAV 데이터 청크를 찾지 못했습니다.')
}

/**
 * API가 돌려준 오디오 바이트를 24kHz 모노 Float32 샘플로 디코딩한다.
 * - RIFF(WAV) 등 컨테이너: Web Audio API(decodeAudioData)로 디코딩
 * - 헤더 없는 PCM(audio/l16): 16-bit LE로 직접 해석
 */
export async function decodeToSamples(
  bytes: Uint8Array<ArrayBuffer>,
  mimeType = 'audio/wav',
  sampleRate = SAMPLE_RATE,
): Promise<Float32Array> {
  const rawPcm = /l16|pcm/i.test(mimeType) && !isRiff(bytes)
  if (rawPcm) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    return resample(pcm16ToFloat(view, 0, bytes.byteLength), sampleRate, SAMPLE_RATE)
  }
  try {
    // 24kHz 오프라인 컨텍스트로 디코딩하면 결과가 자동으로 24kHz로 맞춰진다.
    const ctx = new OfflineAudioContext(1, 1, SAMPLE_RATE)
    const buffer = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
    if (buffer.numberOfChannels === 1) return buffer.getChannelData(0).slice()
    const out = new Float32Array(buffer.length)
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const ch = buffer.getChannelData(c)
      for (let i = 0; i < out.length; i++) out[i] += ch[i] / buffer.numberOfChannels
    }
    return out
  } catch (e) {
    if (isRiff(bytes)) return parseWavManually(bytes)
    throw e
  }
}

/** Float32 샘플 → 16-bit PCM WAV Blob */
export function encodeWav(samples: Float32Array, sampleRate = SAMPLE_RATE): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeStr(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return new Blob([buffer], { type: 'audio/wav' })
}

/**
 * 앞뒤 무음을 잘라낸다(약간의 여유는 남김).
 * 청크마다 꼬리 무음 길이가 달라도 설정한 무음 간격이 일정하게 들리도록 하기 위함.
 */
export function trimSilence(samples: Float32Array, threshold = 0.004, padMs = 40): Float32Array {
  let start = 0
  let end = samples.length - 1
  while (start < end && Math.abs(samples[start]) < threshold) start++
  while (end > start && Math.abs(samples[end]) < threshold) end--
  if (start >= end) return samples
  const pad = Math.round((padMs / 1000) * SAMPLE_RATE)
  return samples.subarray(Math.max(0, start - pad), Math.min(samples.length, end + pad + 1))
}

/** 청크들을 무음 간격과 함께 이어 붙인다. 경계에는 짧은 페이드를 걸어 클릭음을 막는다. */
/** 말소리 구간(무음 제외)의 RMS와 최대 진폭 */
function loudness(samples: Float32Array): { rms: number; peak: number } {
  let sum = 0
  let n = 0
  let peak = 0
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i])
    if (a > peak) peak = a
    if (a > 0.01) {
      sum += a * a
      n++
    }
  }
  return { rms: n ? Math.sqrt(sum / n) : 0, peak }
}

/** 청크들의 음량을 중앙값 수준으로 맞춘다 (과도한 증폭·클리핑은 제한) */
export function matchLoudness(parts: Float32Array[]): Float32Array[] {
  const stats = parts.map(loudness)
  const sorted = stats.map((s) => s.rms).filter((r) => r > 0).sort((a, b) => a - b)
  if (sorted.length < 2) return parts
  const target = sorted[Math.floor(sorted.length / 2)]
  return parts.map((p, i) => {
    const { rms, peak } = stats[i]
    if (!rms) return p
    let gain = Math.min(2.5, Math.max(0.4, target / rms))
    if (peak * gain > 0.98) gain = 0.98 / peak
    if (Math.abs(gain - 1) < 0.02) return p
    const out = new Float32Array(p.length)
    for (let j = 0; j < p.length; j++) out[j] = p[j] * gain
    return out
  })
}

export function mergeSamples(list: Float32Array[], gapMs: number, speed = 1, normalize = false): Float32Array {
  const trimmed = list.map((s) => trimSilence(s))
  const parts = (normalize ? matchLoudness(trimmed) : trimmed).map((s) => timeStretch(s, speed))
  const gap = Math.round((gapMs / 1000) * SAMPLE_RATE)
  const total = parts.reduce((n, p) => n + p.length, 0) + gap * Math.max(0, parts.length - 1)
  const out = new Float32Array(total)
  const fade = Math.round(0.008 * SAMPLE_RATE)
  let pos = 0
  parts.forEach((p, idx) => {
    out.set(p, pos)
    const f = Math.min(fade, Math.floor(p.length / 2))
    for (let i = 0; i < f; i++) {
      const g = i / f
      out[pos + i] *= g
      out[pos + p.length - 1 - i] *= g
    }
    pos += p.length + (idx < parts.length - 1 ? gap : 0)
  })
  return out
}

export function formatDuration(sec: number): string {
  const s = Math.round(sec)
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

export function downloadUrl(url: string, filename: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
}

/**
 * 음높이를 유지한 채 재생 속도만 바꾼다 (WSOLA 방식 타임 스트레치).
 * speed 2.0 = 두 배 빠르게(길이 절반), 0.5 = 두 배 느리게.
 */
export function timeStretch(input: Float32Array, speed: number): Float32Array {
  const N = 1024 // 프레임 길이 (약 43ms)
  const Hs = N / 2 // 출력 쪽 이동 간격
  if (Math.abs(speed - 1) < 0.01 || input.length < N * 4) return input
  const Ha = Hs * speed // 입력 쪽 이동 간격
  const tol = 220 // 가장 잘 이어지는 위치를 찾는 탐색 범위(샘플)
  const win = new Float32Array(N)
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)

  const frames = Math.max(1, Math.floor((input.length - N - tol) / Ha))
  const out = new Float32Array(frames * Hs + N)
  const norm = new Float32Array(out.length)
  let prev = 0
  for (let k = 0; k < frames; k++) {
    let pos = Math.round(k * Ha)
    if (k > 0) {
      // 직전 프레임이 자연스럽게 이어졌을 위치(prev + Hs)와 가장 닮은 지점을 고른다
      const ref = prev + Hs
      let best = -Infinity
      let bestD = 0
      const lo = Math.max(-tol, -pos)
      const hi = Math.min(tol, input.length - N - pos)
      for (let d = lo; d <= hi; d += 2) {
        let corr = 0
        for (let i = 0; i < Hs; i += 4) corr += input[ref + i] * input[pos + d + i]
        if (corr > best) {
          best = corr
          bestD = d
        }
      }
      pos += bestD
    }
    const o = k * Hs
    for (let i = 0; i < N; i++) {
      out[o + i] += input[pos + i] * win[i]
      norm[o + i] += win[i]
    }
    prev = pos
  }
  for (let i = 0; i < out.length; i++) if (norm[i] > 1e-3) out[i] /= norm[i]
  return out
}
