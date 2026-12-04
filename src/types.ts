export type ChunkStatus = 'idle' | 'generating' | 'retrying' | 'done' | 'error'

export interface ChunkAudio {
  /** 24kHz 모노 Float32 샘플 (병합용 원본) */
  samples: Float32Array
  /** 개별 재생/다운로드용 WAV Blob URL */
  url: string
  duration: number
}

export interface Chunk {
  id: string
  text: string
  status: ChunkStatus
  message?: string
  audio?: ChunkAudio
  /** 재생성할 때마다 1씩 늘어나 시드를 바꾼다 (같은 문장의 다른 결과 뽑기) */
  variant: number
  /** 오디오 생성 후 텍스트가 수정되어 다시 생성이 필요한 상태 */
  stale: boolean
}

export interface Settings {
  model: string
  voice: string
  style: string
  temperature: number
  /** 모든 청크에 동일하게 적용할 시드 (음색 일관성) */
  seed: number
  chunkSize: number
  delaySec: number
  gapMs: number
  /** 재생 속도 배율 (음높이 유지). 1 = 원래 속도 */
  speed: number
  /** 병합 시 청크 간 음량을 같은 수준으로 맞춘다 */
  normalize: boolean
}

export interface CustomVoice {
  id: string
  name: string
}

export const DEFAULT_SETTINGS: Settings = {
  model: 'gemini-3.8-flash-tts',
  voice: 'Kore',
  style: '차분하고 안정적인 30대 여성 내레이터. 일정한 속도와 톤을 유지하고 과장하지 말 것.',
  temperature: 0.3,
  seed: 42,
  chunkSize: 1000,
  delaySec: 3,
  gapMs: 400,
  speed: 1,
  normalize: true,
}

export const MODELS = [
  { id: 'gemini-3.8-flash-tts', label: 'Gemini 3.8 Flash TTS — 고품질' },
  { id: 'gemini-3.8-flash-lite-tts', label: 'Gemini 3.8 Flash-Lite TTS — 빠른 속도·저비용' },
]

export const VOICES: { name: string; trait: string }[] = [
  { name: 'Kore', trait: '단단함' },
  { name: 'Aoede', trait: '산뜻함' },
  { name: 'Puck', trait: '경쾌함' },
  { name: 'Charon', trait: '정보 전달형' },
  { name: 'Fenrir', trait: '활기참' },
  { name: 'Zephyr', trait: '밝음' },
  { name: 'Leda', trait: '젊은 느낌' },
  { name: 'Orus', trait: '단단함' },
  { name: 'Callirrhoe', trait: '편안함' },
  { name: 'Autonoe', trait: '밝음' },
  { name: 'Enceladus', trait: '숨결 섞인' },
  { name: 'Iapetus', trait: '또렷함' },
  { name: 'Umbriel', trait: '편안함' },
  { name: 'Algieba', trait: '부드러움' },
  { name: 'Despina', trait: '부드러움' },
  { name: 'Erinome', trait: '또렷함' },
  { name: 'Algenib', trait: '거친 저음' },
  { name: 'Rasalgethi', trait: '정보 전달형' },
  { name: 'Laomedeia', trait: '경쾌함' },
  { name: 'Achernar', trait: '여림' },
  { name: 'Alnilam', trait: '단단함' },
  { name: 'Schedar', trait: '고른 톤' },
  { name: 'Gacrux', trait: '성숙함' },
  { name: 'Pulcherrima', trait: '적극적' },
  { name: 'Achird', trait: '친근함' },
  { name: 'Zubenelgenubi', trait: '캐주얼' },
  { name: 'Vindemiatrix', trait: '온화함' },
  { name: 'Sadachbia', trait: '생기 있음' },
  { name: 'Sadaltager', trait: '지적임' },
  { name: 'Sulafat', trait: '따뜻함' },
]
