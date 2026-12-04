import { AudioLines, Download, FlaskConical, Loader2, Play, Plus, Scissors, Square } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ChunkCard from './components/ChunkCard'
import SettingsPanel from './components/SettingsPanel'
import { SAMPLE_RATE, downloadUrl, encodeWav, formatDuration, mergeSamples, timeStretch } from './lib/audioUtils'
import { chunkText, splitChunkText } from './lib/textChunker'
import { MAX_RETRIES, MOCK_MODE, backoffMs, describeError, isAbort, sleep, synthesizeChunk } from './lib/tts'
import { DEFAULT_SETTINGS, type Chunk, type ChunkAudio, type CustomVoice, type Settings } from './types'

const KEY_STORAGE = 'tts-studio.apiKey'
const SETTINGS_STORAGE = 'tts-studio.settings'
const SCRIPT_STORAGE = 'tts-studio.script'
const VOICES_STORAGE = 'tts-studio.customVoices'
const PREVIEW_TEXT = '안녕하세요. 지금 선택하신 목소리와 스타일로 읽어 드리는 미리듣기 문장입니다. 긴 대본도 이 톤 그대로 이어집니다.'

function loadSettings(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_STORAGE) ?? '{}') }
  } catch {
    return DEFAULT_SETTINGS
  }
}

/** 원본 샘플은 그대로 두고, 재생·다운로드용 WAV에만 속도를 적용한다 */
const makeAudio = (samples: Float32Array, speed: number): ChunkAudio => {
  const out = timeStretch(samples, speed)
  return { samples, url: URL.createObjectURL(encodeWav(out)), duration: out.length / SAMPLE_RATE }
}

const newChunk = (text: string): Chunk => ({ id: crypto.randomUUID(), text, status: 'idle', stale: false, variant: 0 })

function loadCustomVoices(): CustomVoice[] {
  try {
    const v = JSON.parse(localStorage.getItem(VOICES_STORAGE) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

interface RunState {
  mode: 'all' | 'single'
  done: number
  total: number
  note?: string
}

export default function App() {
  const [apiKey, setApiKey] = useState(() => localStorage.getItem(KEY_STORAGE) ?? '')
  const [settings, setSettings] = useState<Settings>(loadSettings)
  const [script, setScript] = useState(() => localStorage.getItem(SCRIPT_STORAGE) ?? '')
  const [chunks, setChunksState] = useState<Chunk[]>([])
  const [run, setRun] = useState<RunState | null>(null)
  const [notice, setNotice] = useState('')
  const [merged, setMerged] = useState<{ url: string; duration: number } | null>(null)
  const [customVoices, setCustomVoices] = useState<CustomVoice[]>(loadCustomVoices)
  useEffect(() => localStorage.setItem(VOICES_STORAGE, JSON.stringify(customVoices)), [customVoices])
  const [preview, setPreview] = useState<{ loading: boolean; url?: string; error?: string }>({ loading: false })

  // 비동기 생성 루프가 항상 최신 값을 읽도록 ref에 동기화
  const chunksRef = useRef<Chunk[]>([])
  const settingsRef = useRef(settings)
  const apiKeyRef = useRef(apiKey)
  const abortRef = useRef<AbortController | null>(null)
  useEffect(() => {
    settingsRef.current = settings
    apiKeyRef.current = apiKey
  }, [settings, apiKey])

  const setChunks = useCallback((fn: (prev: Chunk[]) => Chunk[]) => {
    chunksRef.current = fn(chunksRef.current)
    setChunksState(chunksRef.current)
  }, [])
  const patchChunk = useCallback(
    (id: string, patch: Partial<Chunk>) => setChunks((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c))),
    [setChunks],
  )

  useEffect(() => localStorage.setItem(SETTINGS_STORAGE, JSON.stringify(settings)), [settings])
  useEffect(() => {
    const t = setTimeout(() => localStorage.setItem(SCRIPT_STORAGE, script), 400)
    return () => clearTimeout(t)
  }, [script])

  // ── 속도: 슬라이더를 멈춘 뒤 한 번만 반영하고, 이미 생성된 청크 오디오도 다시 만든다 (API 재호출 없음) ──
  const [speed, setSpeed] = useState(settings.speed)
  useEffect(() => {
    const t = setTimeout(() => setSpeed(settings.speed), 350)
    return () => clearTimeout(t)
  }, [settings.speed])
  useEffect(() => {
    if (!chunksRef.current.some((c) => c.audio)) return
    setChunks((prev) =>
      prev.map((c) => {
        if (!c.audio) return c
        URL.revokeObjectURL(c.audio.url)
        return { ...c, audio: makeAudio(c.audio.samples, speed) }
      }),
    )
  }, [speed, setChunks])

  // ── 병합: 모든 청크에 오디오가 준비되면 자동으로 하나로 합친다 ──
  const audioKey = chunks.map((c) => c.audio?.url ?? '-').join('|')
  const allReady = chunks.length > 0 && chunks.every((c) => c.audio)
  useEffect(() => {
    if (!allReady) {
      setMerged(null)
      return
    }
    const samples = mergeSamples(
      chunksRef.current.map((c) => c.audio!.samples),
      settings.gapMs,
      speed,
      settings.normalize,
    )
    const url = URL.createObjectURL(encodeWav(samples))
    setMerged({ url, duration: samples.length / SAMPLE_RATE })
    return () => URL.revokeObjectURL(url)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioKey, allReady, settings.gapMs, settings.normalize])

  // ── 대본 분할 ──
  const handleSplit = () => {
    const parts = chunkText(script, settings.chunkSize)
    if (!parts.length) return setNotice('분할할 대본이 없습니다.')
    if (chunksRef.current.some((c) => c.audio) && !confirm('이미 생성된 오디오가 모두 사라집니다. 다시 분할할까요?'))
      return
    chunksRef.current.forEach((c) => c.audio && URL.revokeObjectURL(c.audio.url))
    setChunks(() => parts.map(newChunk))
    setNotice('')
  }

  // ── 청크 하나 생성 (자동 재시도 포함). 성공 여부를 돌려준다 ──
  const generateOne = async (id: string, signal: AbortSignal): Promise<boolean> => {
    const before = chunksRef.current.find((c) => c.id === id)
    if (!before || !before.text.trim()) return false
    for (let attempt = 0; ; attempt++) {
      patchChunk(id, { status: 'generating', message: attempt ? `재시도 ${attempt}/${MAX_RETRIES} 진행 중…` : undefined })
      try {
        const cur = chunksRef.current.find((c) => c.id === id)!
        const base = settingsRef.current
        // 모든 청크는 같은 시드를 쓰고, 다시 뽑은 청크만 시드를 옮겨 다른 결과를 얻는다
        const samples = await synthesizeChunk(apiKeyRef.current, cur.text.trim(), { ...base, seed: base.seed + cur.variant }, signal)
        const old = chunksRef.current.find((c) => c.id === id)?.audio
        if (old) URL.revokeObjectURL(old.url)
        patchChunk(id, {
          status: 'done',
          stale: false,
          message: undefined,
          audio: makeAudio(samples, settingsRef.current.speed),
        })
        return true
      } catch (e) {
        if (isAbort(e, signal)) {
          const cur = chunksRef.current.find((c) => c.id === id)
          patchChunk(id, { status: cur?.audio ? 'done' : 'idle', message: undefined })
          throw e
        }
        const info = describeError(e)
        if (info.retryable && attempt < MAX_RETRIES) {
          const wait = backoffMs(attempt, info)
          patchChunk(id, {
            status: 'retrying',
            message: `${info.message} — ${Math.round(wait / 1000)}초 후 자동 재시도 (${attempt + 1}/${MAX_RETRIES})`,
          })
          try {
            await sleep(wait, signal)
          } catch (abortErr) {
            const cur = chunksRef.current.find((c) => c.id === id)
            patchChunk(id, { status: cur?.audio ? 'done' : 'idle', message: undefined })
            throw abortErr
          }
          continue
        }
        patchChunk(id, {
          status: 'error',
          message: info.retryable ? `${info.message} (재시도 ${MAX_RETRIES}회 모두 실패)` : info.message,
        })
        return false
      }
    }
  }

  const ensureKey = () => {
    if (MOCK_MODE || apiKeyRef.current) return true
    setNotice('먼저 설정 패널에서 Gemini API Key를 저장하세요.')
    return false
  }

  // ── 전체 순차 생성: 한 번에 1개씩, 청크 사이에 대기 ──
  const startAll = async () => {
    if (run || !ensureKey()) return
    let targets = chunksRef.current.filter((c) => c.text.trim() && (!c.audio || c.stale))
    if (!targets.length) {
      if (!confirm('모든 청크가 이미 생성되어 있습니다. 전체를 다시 생성할까요?')) return
      targets = chunksRef.current.filter((c) => c.text.trim())
    }
    const ids = targets.map((c) => c.id)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setNotice('')
    setRun({ mode: 'all', done: 0, total: ids.length })
    let failed = 0
    try {
      for (let i = 0; i < ids.length; i++) {
        if (!chunksRef.current.some((c) => c.id === ids[i])) continue
        setRun({ mode: 'all', done: i, total: ids.length })
        const ok = await generateOne(ids[i], ctrl.signal)
        if (!ok) failed++
        setRun({ mode: 'all', done: i + 1, total: ids.length })
        const delay = settingsRef.current.delaySec * 1000
        if (i < ids.length - 1 && delay > 0) {
          setRun({ mode: 'all', done: i + 1, total: ids.length, note: `다음 호출까지 ${settingsRef.current.delaySec}초 대기` })
          await sleep(delay, ctrl.signal)
        }
      }
      setNotice(failed ? `${failed}개 청크가 실패했습니다. 해당 카드에서 다시 생성하세요.` : '')
    } catch (e) {
      if (isAbort(e, ctrl.signal)) setNotice('생성을 중지했습니다. 완료된 청크는 그대로 유지됩니다.')
      else setNotice(describeError(e).message)
    } finally {
      abortRef.current = null
      setRun(null)
    }
  }

  // ── 부분 재생성: 해당 청크만 덮어쓴다 ──
  const regenerate = async (id: string) => {
    if (run || !ensureKey()) return
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setNotice('')
    setRun({ mode: 'single', done: 0, total: 1 })
    // 텍스트를 안 바꾸고 다시 생성하면 같은 음성이 나오므로, 시드를 옮겨 다른 결과를 뽑는다
    const target = chunksRef.current.find((c) => c.id === id)
    if (target?.audio && !target.stale) patchChunk(id, { variant: target.variant + 1 })
    try {
      await generateOne(id, ctrl.signal)
    } catch (e) {
      if (!isAbort(e, ctrl.signal)) setNotice(describeError(e).message)
    } finally {
      abortRef.current = null
      setRun(null)
    }
  }

  const stop = () => abortRef.current?.abort()

  // ── 미리듣기: 현재 설정으로 짧은 샘플 문장을 생성해 바로 들려준다 ──
  const previewVoice = async () => {
    if (run || preview.loading) return
    if (!ensureKey()) return setPreview({ loading: false, error: '먼저 API Key를 저장하세요.' })
    if (preview.url) URL.revokeObjectURL(preview.url)
    setPreview({ loading: true })
    try {
      const samples = await synthesizeChunk(apiKeyRef.current, PREVIEW_TEXT, settingsRef.current, new AbortController().signal)
      setPreview({ loading: false, url: URL.createObjectURL(encodeWav(timeStretch(samples, settingsRef.current.speed))) })
    } catch (e) {
      setPreview({ loading: false, error: describeError(e).message })
    }
  }

  // ── 청크 편집 ──
  const editText = (id: string, text: string) =>
    setChunks((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, text, stale: !!c.audio, status: c.status === 'error' ? 'idle' : c.status, message: undefined } : c,
      ),
    )

  const splitChunk = (id: string, cursor?: number) => {
    const target = chunksRef.current.find((c) => c.id === id)
    if (!target) return
    const parts = splitChunkText(target.text, cursor)
    if (!parts) return setNotice('나눌 수 있는 문장 경계가 없습니다. 텍스트 안에 커서를 두고 다시 눌러 보세요.')
    if (target.audio) URL.revokeObjectURL(target.audio.url)
    setChunks((prev) => prev.flatMap((c) => (c.id === id ? parts.map(newChunk) : [c])))
    setNotice('')
  }

  const mergeWithNext = (id: string) => {
    const list = chunksRef.current
    const i = list.findIndex((c) => c.id === id)
    if (i < 0 || i >= list.length - 1) return
    ;[list[i], list[i + 1]].forEach((c) => c.audio && URL.revokeObjectURL(c.audio.url))
    const joined = newChunk(`${list[i].text.trim()}\n\n${list[i + 1].text.trim()}`)
    setChunks((prev) => [...prev.slice(0, i), joined, ...prev.slice(i + 2)])
  }

  const deleteChunk = (id: string) => {
    const target = chunksRef.current.find((c) => c.id === id)
    if (target?.audio) URL.revokeObjectURL(target.audio.url)
    setChunks((prev) => prev.filter((c) => c.id !== id))
  }

  const stats = useMemo(() => {
    const ready = chunks.filter((c) => c.audio && !c.stale).length
    const stale = chunks.filter((c) => c.audio && c.stale).length
    return { ready, stale, total: chunks.length }
  }, [chunks])

  const estimate = useMemo(() => chunkText(script, settings.chunkSize).length, [script, settings.chunkSize])
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
  const progress = run?.mode === 'all' ? Math.round((run.done / run.total) * 100) : 0

  return (
    <div className="min-h-screen">
      <header className="border-b border-stone-200 bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3 sm:px-6">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-800 text-white">
            <AudioLines className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-base font-bold leading-tight text-slate-900">롱폼 내레이션 스튜디오</h1>
            <p className="text-xs text-slate-500">Gemini 3.8 TTS · 긴 대본도 한 목소리로</p>
          </div>
          <span className="ml-auto rounded-full border border-stone-200 bg-stone-50 px-3 py-1 text-xs font-semibold text-slate-600">
            세명고 이동진 제작
          </span>
          {MOCK_MODE && (
            <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2.5 py-1 text-[11px] font-semibold text-violet-700">
              <FlaskConical className="h-3 w-3" /> 테스트 모드 (API 미호출 · 테스트 톤)
            </span>
          )}
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[320px_minmax(0,1fr)]">
        <aside className="lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)] lg:self-start lg:overflow-y-auto lg:pr-1">
          <SettingsPanel
            apiKey={apiKey}
            onSaveKey={(k) => {
              localStorage.setItem(KEY_STORAGE, k)
              setApiKey(k)
              setNotice('')
            }}
            onDeleteKey={() => {
              localStorage.removeItem(KEY_STORAGE)
              setApiKey('')
            }}
            settings={settings}
            onChange={(patch) => setSettings((s) => ({ ...s, ...patch }))}
            disabled={!!run}
            preview={preview}
            onPreview={previewVoice}
            customVoices={customVoices}
            onVoiceCreated={(v) => {
              setCustomVoices((list) => [v, ...list.filter((x) => x.id !== v.id)])
              setSettings((s) => ({ ...s, voice: v.id }))
            }}
            onVoiceRemoved={(id) => {
              setCustomVoices((list) => list.filter((x) => x.id !== id))
              setSettings((s) => (s.voice === id ? { ...s, voice: DEFAULT_SETTINGS.voice } : s))
            }}
          />
        </aside>

        <main className="min-w-0 space-y-4">
          <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-800">대본 입력</h2>
              <span className="text-xs text-slate-400">
                {script.length.toLocaleString()}자{estimate > 0 && ` · 약 ${estimate}개 청크 예상`}
              </span>
            </div>
            <textarea
              className="block min-h-48 w-full resize-y rounded-lg border border-stone-200 bg-stone-50/60 px-3 py-2.5 text-sm leading-relaxed outline-none transition focus:border-slate-400 focus:bg-white"
              placeholder="긴 대본을 여기에 붙여넣으세요. 빈 줄로 문단을 구분하면 문단 경계에서 우선 분할됩니다."
              value={script}
              onChange={(e) => setScript(e.target.value)}
            />
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                className="inline-flex items-center gap-2 rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:opacity-40"
                disabled={!script.trim() || !!run}
                onClick={handleSplit}
              >
                <Scissors className="h-4 w-4" /> 대본 분할하기
              </button>
              <span className="text-xs text-slate-400">
                문단 → 문장 종결(. ? !) 순서로 경계를 찾아 {settings.chunkSize.toLocaleString()}자 이내로 나눕니다.
              </span>
            </div>
          </section>

          {notice && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800" role="status">
              {notice}
            </p>
          )}

          {chunks.length > 0 && (
            <>
              <div className="flex items-center justify-between px-1">
                <h2 className="text-sm font-bold text-slate-800">
                  청크 {chunks.length}개
                  <span className="ml-2 text-xs font-normal text-slate-400">
                    생성 전·후 언제든 텍스트를 고치고, 나누거나 합칠 수 있습니다.
                  </span>
                </h2>
              </div>
              <div className="space-y-3">
                {chunks.map((c, i) => (
                  <ChunkCard
                    key={c.id}
                    chunk={c}
                    index={i}
                    isLast={i === chunks.length - 1}
                    locked={!!run}
                    maxChars={settings.chunkSize}
                    onText={(t) => editText(c.id, t)}
                    onGenerate={() => regenerate(c.id)}
                    onSplit={(cursor) => splitChunk(c.id, cursor)}
                    onMergeNext={() => mergeWithNext(c.id)}
                    onDelete={() => deleteChunk(c.id)}
                    onDownload={() => c.audio && downloadUrl(c.audio.url, `chunk-${String(i + 1).padStart(2, '0')}.wav`)}
                  />
                ))}
              </div>
              <button
                type="button"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-stone-300 py-2.5 text-xs font-semibold text-slate-500 transition hover:border-slate-400 hover:text-slate-800 disabled:opacity-40"
                disabled={!!run}
                onClick={() => setChunks((prev) => [...prev, newChunk('')])}
              >
                <Plus className="h-3.5 w-3.5" /> 빈 청크 추가
              </button>

              {/* 하단 고정 바: 순차 생성 · 진행률 · 병합 미리듣기 · 다운로드 */}
              <div className="sticky bottom-3 z-10 rounded-2xl border border-stone-200 bg-white/95 p-3 shadow-lg backdrop-blur sm:p-4">
                {run?.mode === 'all' && (
                  <div className="mb-3">
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700" role="status">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        {Math.min(run.done + 1, run.total)} / {run.total} 청크 생성 중...
                      </span>
                      <span className="text-slate-400">{run.note ?? `${progress}%`}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-stone-100">
                      <div
                        className="h-full rounded-full bg-slate-800 transition-all duration-500"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-3">
                  {run ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-500"
                      onClick={stop}
                    >
                      <Square className="h-4 w-4 fill-current" /> 중지
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="inline-flex items-center gap-2 rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-700"
                      onClick={startAll}
                    >
                      <Play className="h-4 w-4 fill-current" />
                      {stats.ready === 0 && stats.stale === 0 ? '전체 생성 시작' : stats.ready === stats.total ? '전체 다시 생성' : '남은 청크 생성'}
                    </button>
                  )}
                  <span className="text-xs text-slate-500">
                    완료 {stats.ready} / {stats.total}
                    {stats.stale > 0 && <span className="ml-1.5 font-semibold text-amber-600">· 수정됨 {stats.stale}</span>}
                  </span>

                  {merged ? (
                    <>
                      <audio controls preload="metadata" src={merged.url} className="h-9 min-w-0 flex-1 basis-56" />
                      <span className="text-xs text-slate-500">전체 {formatDuration(merged.duration)}</span>
                      <button
                        type="button"
                        className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500"
                        onClick={() => downloadUrl(merged.url, `narration-${stamp()}.wav`)}
                      >
                        <Download className="h-4 w-4" /> 전체 통합 파일 다운로드 (.wav)
                      </button>
                    </>
                  ) : (
                    <span className="ml-auto text-xs text-slate-400">모든 청크가 생성되면 자동으로 병합됩니다.</span>
                  )}
                </div>
                {merged && stats.stale > 0 && (
                  <p className="mt-2 text-[11px] text-amber-700">
                    수정된 청크 {stats.stale}개는 아직 이전 오디오로 병합되어 있습니다. 해당 구간을 다시 생성하세요.
                  </p>
                )}
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  )
}
