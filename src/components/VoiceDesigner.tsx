import { ChevronDown, Loader2, Trash2, Wand2 } from 'lucide-react'
import { useState } from 'react'
import { createCustomVoice, deleteCustomVoice, describeError, MOCK_MODE } from '../lib/tts'
import { VOICES, type CustomVoice, type Settings } from '../types'

interface Props {
  apiKey: string
  settings: Settings
  customVoices: CustomVoice[]
  disabled: boolean
  onCreated: (voice: CustomVoice) => void
  onRemoved: (id: string) => void
}

const DEFAULT_DESC =
  '30대 한국인 여성 내레이터. 낮고 차분한 음색, 또렷한 발음. 감정 기복 없이 평탄하고 일정한 속도로 읽는 다큐멘터리 톤.'

const inputCls =
  'w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-slate-500 focus:ring-2 focus:ring-slate-200 disabled:opacity-60'

/** 글로 설명해 전용 목소리를 만들고, 그 목소리 ID를 모든 청크에 고정해서 쓴다. */
export default function VoiceDesigner({ apiKey, settings, customVoices, disabled, onCreated, onRemoved }: Props) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('내 내레이터')
  const [desc, setDesc] = useState(DEFAULT_DESC)
  const [useBase, setUseBase] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sampleUrl, setSampleUrl] = useState('')

  const isPrebuilt = VOICES.some((v) => v.name === settings.voice)
  const selectedCustom = customVoices.find((v) => v.id === settings.voice)

  const create = async () => {
    if (!MOCK_MODE && !apiKey) return setError('먼저 API Key를 저장하세요.')
    setBusy(true)
    setError('')
    try {
      const res = await createCustomVoice(apiKey, {
        model: settings.model,
        name: name.trim() || '내 내레이터',
        description: desc.trim(),
        baseVoice: useBase && isPrebuilt ? settings.voice : undefined,
      })
      if (sampleUrl) URL.revokeObjectURL(sampleUrl)
      setSampleUrl(res.sampleUrl ?? '')
      onCreated({ id: res.id, name: name.trim() || '내 내레이터' })
    } catch (e) {
      const info = describeError(e)
      setError(
        info.status === 403 || info.status === 401 || /tier|billing|paid|permission/i.test(String((e as Error)?.message))
          ? `${info.message} 이 기능은 유료 등급(Tier 1 이상) 프로젝트가 필요할 수 있습니다.`
          : info.message,
      )
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!selectedCustom) return
    if (!confirm(`'${selectedCustom.name}' 목소리를 삭제할까요? Google 계정에 저장된 목소리도 함께 삭제되며 되돌릴 수 없습니다.`)) return
    try {
      await deleteCustomVoice(apiKey, selectedCustom.id)
    } catch (e) {
      setError(`서버에서 삭제하지 못했습니다(${describeError(e).message}). 목록에서만 지웁니다.`)
    }
    onRemoved(selectedCustom.id)
  }

  return (
    <div className="rounded-xl border border-stone-200 bg-stone-50/70">
      <button
        type="button"
        className="flex w-full items-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-slate-700"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <Wand2 className="h-3.5 w-3.5" /> 전용 목소리 만들기
        <ChevronDown className={`ml-auto h-4 w-4 text-slate-400 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-stone-200 p-3">
          <p className="text-[11px] leading-relaxed text-slate-500">
            원하는 목소리를 글로 설명하면 나만의 목소리가 만들어지고, 이후 모든 청크가 그 목소리 하나로 고정됩니다.
          </p>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">이름</span>
            <input className={inputCls} value={name} maxLength={40} disabled={busy} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-slate-600">목소리 설명</span>
            <textarea
              className={`${inputCls} min-h-24 resize-y leading-relaxed`}
              value={desc}
              disabled={busy}
              onChange={(e) => setDesc(e.target.value)}
            />
          </label>
          <label className="flex items-start gap-2 text-[11px] leading-relaxed text-slate-600">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={useBase && isPrebuilt}
              disabled={busy || !isPrebuilt}
              onChange={(e) => setUseBase(e.target.checked)}
            />
            <span>
              현재 선택한 기본 화자{isPrebuilt ? `(${settings.voice})` : ''}를 바탕으로 변형하기
              <span className="block text-slate-400">유료 등급 프로젝트에서만 동작합니다.</span>
            </span>
          </label>
          <button
            type="button"
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-white transition hover:bg-slate-700 disabled:pointer-events-none disabled:opacity-40"
            disabled={disabled || busy || !desc.trim()}
            onClick={create}
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
            {busy ? '목소리 만드는 중…' : '목소리 만들기'}
          </button>
          {sampleUrl && (
            <div>
              <span className="mb-1 block text-[11px] font-semibold text-emerald-700">만들어진 목소리 샘플 · 화자로 선택됨</span>
              <audio key={sampleUrl} controls src={sampleUrl} className="h-9 w-full" />
            </div>
          )}
          {error && (
            <p className="text-[11px] leading-relaxed text-rose-600" role="alert">
              {error}
            </p>
          )}
          {selectedCustom && (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400 hover:text-rose-600 disabled:opacity-40"
              disabled={disabled || busy}
              onClick={remove}
            >
              <Trash2 className="h-3 w-3" /> 선택한 전용 목소리 '{selectedCustom.name}' 삭제
            </button>
          )}
        </div>
      )}
    </div>
  )
}
