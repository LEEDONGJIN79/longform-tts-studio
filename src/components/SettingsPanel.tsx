import { Eye, EyeOff, KeyRound, Loader2, RotateCcw, Save, Trash2, Volume2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { DEFAULT_SETTINGS, MODELS, VOICES, type CustomVoice, type Settings } from '../types'
import VoiceDesigner from './VoiceDesigner'

interface Props {
  apiKey: string
  onSaveKey: (key: string) => void
  onDeleteKey: () => void
  settings: Settings
  onChange: (patch: Partial<Settings>) => void
  disabled: boolean
  preview: { loading: boolean; url?: string; error?: string }
  onPreview: () => void
  customVoices: CustomVoice[]
  onVoiceCreated: (voice: CustomVoice) => void
  onVoiceRemoved: (id: string) => void
}

const inputCls =
  'w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-slate-500 focus:ring-2 focus:ring-slate-200 disabled:opacity-60'

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-semibold text-slate-600">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] leading-relaxed text-slate-400">{hint}</span>}
    </label>
  )
}

function Slider(props: {
  label: string
  value: number
  min: number
  max: number
  step: number
  display: string
  hint?: string
  disabled?: boolean
  onChange: (v: number) => void
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center justify-between text-xs font-semibold text-slate-600">
        {props.label}
        <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">{props.display}</span>
      </span>
      <input
        type="range"
        className="w-full"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        disabled={props.disabled}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
      {props.hint && <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-400">{props.hint}</span>}
    </label>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="mb-3 text-sm font-bold text-slate-800">{title}</h2>
      <div className="space-y-4">{children}</div>
    </section>
  )
}

export default function SettingsPanel({ apiKey, onSaveKey, onDeleteKey, settings, onChange, disabled, preview, onPreview, customVoices, onVoiceCreated, onVoiceRemoved }: Props) {
  const [draft, setDraft] = useState(apiKey)
  const [show, setShow] = useState(false)
  const dirty = draft.trim() !== apiKey

  return (
    <div className="space-y-4">
      <Section title="API 설정">
        <Field
          label="Gemini API Key"
          hint="이 브라우저의 localStorage에만 저장되며, Google API 외에는 전송되지 않습니다."
        >
          <div className="relative">
            <KeyRound className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type={show ? 'text' : 'password'}
              className={`${inputCls} px-8 font-mono`}
              placeholder="AIza..."
              autoComplete="off"
              spellCheck={false}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button
              type="button"
              className="absolute right-2 top-2 rounded p-0.5 text-slate-400 hover:text-slate-700"
              onClick={() => setShow((v) => !v)}
              aria-label={show ? 'API Key 숨기기' : 'API Key 보기'}
            >
              {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </Field>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-white transition hover:bg-slate-700 disabled:opacity-40"
            disabled={!draft.trim() || !dirty}
            onClick={() => onSaveKey(draft.trim())}
          >
            <Save className="h-3.5 w-3.5" /> 저장
          </button>
          <button
            type="button"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-300 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-rose-300 hover:text-rose-600 disabled:opacity-40"
            disabled={!apiKey}
            onClick={() => {
              onDeleteKey()
              setDraft('')
            }}
          >
            <Trash2 className="h-3.5 w-3.5" /> 삭제
          </button>
        </div>
        <p className={`text-[11px] font-medium ${apiKey ? 'text-emerald-600' : 'text-amber-600'}`}>
          {apiKey ? (dirty ? '● 저장된 키 있음 (변경 사항 미저장)' : '● 키 저장됨') : '○ 저장된 키 없음'}
        </p>
        <Field label="모델">
          <select
            className={inputCls}
            value={settings.model}
            disabled={disabled}
            onChange={(e) => onChange({ model: e.target.value })}
          >
            {MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </Field>
      </Section>

      <Section title="음성 고정">
        <Field label="화자 (Voice Preset)" hint="모든 청크에 같은 화자가 적용됩니다.">
          <select
            className={inputCls}
            value={settings.voice}
            disabled={disabled}
            onChange={(e) => onChange({ voice: e.target.value })}
          >
            {customVoices.length > 0 && (
              <optgroup label="내 전용 목소리">
                {customVoices.map((v) => (
                  <option key={v.id} value={v.id}>
                    ★ {v.name}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="기본 화자">
              {VOICES.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name} — {v.trait}
                </option>
              ))}
            </optgroup>
          </select>
        </Field>
        <VoiceDesigner
          apiKey={apiKey}
          settings={settings}
          customVoices={customVoices}
          disabled={disabled}
          onCreated={onVoiceCreated}
          onRemoved={onVoiceRemoved}
        />
        <Field label="스타일 지시문" hint="모든 분할 요청에 동일하게 주입됩니다. 대본으로 읽히지 않습니다.">
          <textarea
            className={`${inputCls} min-h-24 resize-y leading-relaxed`}
            value={settings.style}
            disabled={disabled}
            onChange={(e) => onChange({ style: e.target.value })}
          />
        </Field>
        <Slider
          label="Temperature"
          value={settings.temperature}
          min={0}
          max={1}
          step={0.05}
          display={settings.temperature.toFixed(2)}
          hint="낮을수록 톤이 안정적입니다. 권장 0.3"
          disabled={disabled}
          onChange={(v) => onChange({ temperature: v })}
        />
        <Field label="시드 (Seed)" hint="모든 청크에 같은 시드를 써서 음색 흔들림을 줄입니다.">
          <input
            type="number"
            className={`${inputCls} font-mono`}
            value={settings.seed}
            min={0}
            disabled={disabled}
            onChange={(e) => onChange({ seed: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
          />
        </Field>
        <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3">
          <button
            type="button"
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-800 bg-white px-3 py-2 text-xs font-semibold text-slate-800 transition hover:bg-slate-800 hover:text-white disabled:pointer-events-none disabled:opacity-40"
            disabled={disabled || preview.loading}
            onClick={onPreview}
          >
            {preview.loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Volume2 className="h-3.5 w-3.5" />}
            {preview.loading ? '샘플 생성 중…' : '이 설정으로 미리듣기'}
          </button>
          {preview.url && <audio key={preview.url} controls autoPlay src={preview.url} className="mt-2 h-9 w-full" />}
          {preview.error && (
            <p className="mt-2 text-[11px] text-rose-600" role="alert">
              {preview.error}
            </p>
          )}
          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
            현재 모델·화자·스타일·Temperature·시드로 짧은 샘플 문장을 읽습니다. API 요청 1회를 사용합니다.
          </p>
        </div>
      </Section>

      <Section title="분할 · 생성 · 병합">
        <Slider
          label="청크 길이"
          value={settings.chunkSize}
          min={500}
          max={1500}
          step={50}
          display={`${settings.chunkSize.toLocaleString()}자`}
          hint="짧을수록 한 청크 안에서 톤이 흔들릴 가능성이 줄어듭니다."
          disabled={disabled}
          onChange={(v) => onChange({ chunkSize: v })}
        />
        <Slider
          label="호출 간격"
          value={settings.delaySec}
          min={0}
          max={30}
          step={0.5}
          display={`${settings.delaySec}초`}
          hint="무료 등급 분당 요청 제한(RPM)을 피하기 위한 청크 간 대기 시간."
          onChange={(v) => onChange({ delaySec: v })}
        />
        <Slider
          label="무음 간격"
          value={settings.gapMs}
          min={0}
          max={1500}
          step={50}
          display={`${settings.gapMs}ms`}
          hint="병합 시 청크 사이에 넣는 호흡. 바꾸면 즉시 다시 병합됩니다."
          onChange={(v) => onChange({ gapMs: v })}
        />
        <label className="flex items-start gap-2 text-xs text-slate-600">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={settings.normalize}
            onChange={(e) => onChange({ normalize: e.target.checked })}
          />
          <span>
            <span className="font-semibold">청크 간 음량 자동 맞춤</span>
            <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-400">
              병합할 때 청크마다 다른 소리 크기를 같은 수준으로 맞춥니다.
            </span>
          </span>
        </label>
        <div>
          <Slider
            label="재생 속도"
            value={settings.speed}
            min={0.5}
            max={2}
            step={0.05}
            display={`${settings.speed.toFixed(2)}배속`}
            onChange={(v) => onChange({ speed: v })}
          />
          <div className="mt-1.5 grid grid-cols-7 gap-1">
            {[0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.5].map((v) => (
              <button
                key={v}
                type="button"
                className={`rounded-md border px-0 py-1 text-[10px] font-semibold transition ${
                  Math.abs(settings.speed - v) < 0.001
                    ? 'border-slate-800 bg-slate-800 text-white'
                    : 'border-stone-300 text-slate-600 hover:border-slate-400'
                }`}
                onClick={() => onChange({ speed: v })}
              >
                {v.toFixed(1)}
              </button>
            ))}
          </div>
          <span className="mt-1.5 block text-[11px] leading-relaxed text-slate-400">
            목소리 높이는 그대로 두고 빠르기만 바꿉니다. 다시 생성할 필요 없이 청크·통합 파일·다운로드에 바로 반영됩니다.
          </span>
        </div>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400 hover:text-slate-700 disabled:opacity-40"
          disabled={disabled}
          onClick={() => onChange(DEFAULT_SETTINGS)}
        >
          <RotateCcw className="h-3 w-3" /> 기본값으로 되돌리기
        </button>
      </Section>
    </div>
  )
}
