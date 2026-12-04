import { AlertCircle, CheckCircle2, Clock, Combine, Download, Loader2, RefreshCw, Scissors, Sparkles, Trash2 } from 'lucide-react'
import { useRef } from 'react'
import { formatDuration } from '../lib/audioUtils'
import type { Chunk } from '../types'

interface Props {
  chunk: Chunk
  index: number
  isLast: boolean
  /** 다른 작업이 진행 중이라 생성·구조 변경을 막아야 하는 상태 */
  locked: boolean
  maxChars: number
  onText: (text: string) => void
  onGenerate: () => void
  onSplit: (cursor?: number) => void
  onMergeNext: () => void
  onDelete: () => void
  onDownload: () => void
}

function StatusBadge({ chunk }: { chunk: Chunk }) {
  const base = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold'
  if (chunk.status === 'generating')
    return (
      <span className={`${base} bg-sky-50 text-sky-700`}>
        <Loader2 className="h-3 w-3 animate-spin" /> 생성 중
      </span>
    )
  if (chunk.status === 'retrying')
    return (
      <span className={`${base} bg-amber-50 text-amber-700`}>
        <Clock className="h-3 w-3" /> 재시도 대기
      </span>
    )
  if (chunk.status === 'error')
    return (
      <span className={`${base} bg-rose-50 text-rose-700`}>
        <AlertCircle className="h-3 w-3" /> 오류
      </span>
    )
  if (chunk.audio && chunk.stale)
    return (
      <span className={`${base} bg-amber-50 text-amber-700`}>
        <AlertCircle className="h-3 w-3" /> 수정됨 · 재생성 필요
      </span>
    )
  if (chunk.audio)
    return (
      <span className={`${base} bg-emerald-50 text-emerald-700`}>
        <CheckCircle2 className="h-3 w-3" /> 완료 · {formatDuration(chunk.audio.duration)}
      </span>
    )
  return <span className={`${base} bg-stone-100 text-slate-500`}>대기</span>
}

const iconBtn =
  'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-500 transition hover:bg-stone-100 hover:text-slate-800 disabled:pointer-events-none disabled:opacity-35'

export default function ChunkCard(p: Props) {
  const { chunk } = p
  const ref = useRef<HTMLTextAreaElement>(null)
  const busy = chunk.status === 'generating' || chunk.status === 'retrying'
  const over = chunk.text.length > p.maxChars
  const ring = busy
    ? 'border-sky-300 ring-2 ring-sky-100'
    : chunk.status === 'error'
      ? 'border-rose-300'
      : 'border-stone-200'

  return (
    <article className={`rounded-2xl border bg-white p-4 shadow-sm transition ${ring}`}>
      <header className="mb-2 flex flex-wrap items-center gap-2">
        <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-bold text-white">
          #{String(p.index + 1).padStart(2, '0')}
        </span>
        <StatusBadge chunk={chunk} />
        <span className={`text-[11px] ${over ? 'font-semibold text-amber-600' : 'text-slate-400'}`}>
          {chunk.text.length.toLocaleString()}자{over && ' · 기준 초과'}
        </span>
        {chunk.variant > 0 && (
          <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700" title="재생성할 때마다 다른 결과가 나오도록 시드를 바꿉니다">
            다시 뽑기 {chunk.variant}회
          </span>
        )}
        <div className="ml-auto flex items-center">
          <button
            type="button"
            className={iconBtn}
            disabled={p.locked || busy}
            title="커서 위치에서 나누기 (커서가 없으면 가운데 문장 경계)"
            onClick={() => {
              const el = ref.current
              const focused = el && document.activeElement === el
              p.onSplit(focused ? el.selectionStart : undefined)
            }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <Scissors className="h-3.5 w-3.5" /> 나누기
          </button>
          <button
            type="button"
            className={iconBtn}
            disabled={p.locked || busy || p.isLast}
            title="다음 청크와 합치기"
            onClick={p.onMergeNext}
          >
            <Combine className="h-3.5 w-3.5" /> 아래와 합치기
          </button>
          <button
            type="button"
            className={`${iconBtn} hover:!text-rose-600`}
            disabled={p.locked || busy}
            title="청크 삭제"
            aria-label="청크 삭제"
            onClick={p.onDelete}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      <textarea
        ref={ref}
        className="block min-h-28 w-full resize-y rounded-lg border border-stone-200 bg-stone-50/60 px-3 py-2 text-sm leading-relaxed text-slate-800 outline-none transition focus:border-slate-400 focus:bg-white disabled:opacity-70"
        rows={Math.min(10, Math.max(4, Math.ceil(chunk.text.length / 70)))}
        value={chunk.text}
        disabled={busy}
        onChange={(e) => p.onText(e.target.value)}
      />

      {chunk.message && (
        <p
          className={`mt-2 text-xs ${chunk.status === 'error' ? 'text-rose-600' : 'text-amber-700'}`}
          role={chunk.status === 'error' ? 'alert' : 'status'}
        >
          {chunk.message}
        </p>
      )}

      <footer className="mt-3 flex flex-wrap items-center gap-2">
        {chunk.audio && <audio controls preload="metadata" src={chunk.audio.url} className="h-9 min-w-0 flex-1 basis-60" />}
        <div className="ml-auto flex items-center gap-2">
          {chunk.audio && (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-slate-400 hover:text-slate-900"
              onClick={p.onDownload}
              title="이 청크만 WAV로 다운로드"
            >
              <Download className="h-3.5 w-3.5" /> WAV
            </button>
          )}
          <button
            type="button"
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:pointer-events-none disabled:opacity-40 ${
              chunk.audio
                ? 'border border-slate-800 text-slate-800 hover:bg-slate-800 hover:text-white'
                : 'bg-slate-800 text-white hover:bg-slate-700'
            }`}
            disabled={p.locked || busy || !chunk.text.trim()}
            onClick={p.onGenerate}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : chunk.audio ? (
              <RefreshCw className="h-3.5 w-3.5" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {chunk.audio ? '이 구간만 다시 생성' : '이 구간 생성'}
          </button>
        </div>
      </footer>
    </article>
  )
}
