/** NDJSON protocol types and pure state helpers for `pipewire-recorder run --ipc`. */

export type PlaybackStatus = 'playing' | 'paused' | 'stopped' | 'unknown';
export type TrackStatus = 'recording' | 'paused' | 'skipped' | 'invalidated';
export type DaemonStatus = 'starting' | 'running' | 'stopped' | 'error';
export type OutputFormat = 'flac' | 'wav' | 'mp3' | 'opus' | 'ogg' | 'm4a';

export type BitExactStatus =
  | 'verified'
  | 'unverified'
  | {
      clock_resampled: {
        graph_rate: number;
        source_rate: number;
      };
    }
  | {
      bit_depth_reduced: {
        capture_format: string;
        source_format: string;
      };
    }
  | {
      channel_count_changed: {
        capture_channels: number;
        source_channels: number;
      };
    };

export type MultiStreamLayout =
  | 'separate_channels'
  | 'multi_track'
  | 'mix_down';

export const MULTI_STREAM_LAYOUTS: {
  id: MultiStreamLayout;
  label: string;
}[] = [
  { id: 'separate_channels', label: 'Separate channels' },
  { id: 'multi_track', label: 'Multi-track (.mka)' },
  { id: 'mix_down', label: 'Stereo mixdown' }
];

export type ChannelSource = {
  channels: number[];
  media_class: string;
  name: string;
  target: string;
};

export type ManualRecordingOptions = {
  layout?: MultiStreamLayout;
  targets?: string[];
  title?: string;
};

export type BitExactTone = 'ok' | 'warn' | 'error' | 'muted';

export type BitExactBadge = {
  label: string;
  tone: BitExactTone;
  tooltip: string;
};

export type PlayerState = {
  bus: string;
  status: PlaybackStatus;
  volume: number | null;
};

export type NodeState = {
  id: number;
  serial: number;
  app_name: string;
  binary_name: string;
  node_name: string;
  media_name: string;
  media_class?: string;
  volume: number | null;
  mute: boolean;
  is_unity: boolean;
  state: string;
  sample_rate: number | null;
  channels: number | null;
  native_format: string | null;
};

export type VirtualSinkState = {
  enabled: boolean;
  active: boolean;
  sink_name: string;
  playback_name: string;
  playback_node_name: string;
  routed: boolean;
};

export type TrackState = {
  track_id: string;
  title: string;
  artist: string;
  album: string;
  duration_ms: number;
  captured_ms: number;
  status: TrackStatus;
  reason: string | null;
  manual?: boolean;
  sample_rate: number;
  channels: number;
  bit_depth: number;
  bit_exact: BitExactStatus;
  stream_silent: boolean;
  silent_ms: number;
  sources: ChannelSource[];
  layout: MultiStreamLayout | null;
  /** Raw PCM bytes captured so far; omitted by daemons without `disk_spool`. */
  spool_bytes?: number;
};

/** Levels in dBFS over the last meter interval, clamped to `-120..0`. */
export type Level = {
  peak_dbfs: number;
  rms_dbfs: number;
  clipping: boolean;
  /** Decaying peak-hold marker; omitted by daemons without it. */
  peak_hold_dbfs?: number;
};

export type AudioLevels = Level & {
  channels: (Level & { index: number })[];
  /** Filled for multi-stream captures only. */
  sources: (Level & { name: string; silent: boolean })[];
};

/** Floor of the daemon's level meter; a frame at the floor means no audio. */
export const LEVEL_FLOOR_DBFS = -120;

export type RecordedEntry = {
  track_id: string;
  title: string;
  artist: string;
  album: string;
  file_path: string;
  recorded_at_unix: number;
  duration_ms: number;
  /** Source names of a multi-stream recording; absent or empty for single-source ones. */
  sources?: string[];
};

export type MprisPlayerInfo = {
  bus: string;
  short_name: string;
  status: PlaybackStatus;
  track: string | null;
};

export type StreamsInfo = {
  mpris_players: MprisPlayerInfo[];
  pipewire_nodes: NodeState[];
};

export type RecorderSnapshot = {
  daemon: DaemonStatus;
  error: string | null;
  capabilities: string[];
  recording_enabled: boolean;
  manual_recording: boolean;
  capturing: boolean;
  output_dir: string;
  output_format: OutputFormat;
  bitrate_kbps: number;
  mpris_player: string;
  pipewire_target: string;
  enforce_unity_volume: boolean;
  bit_exact_strict: boolean;
  bit_exact_status: BitExactStatus | null;
  bit_exact_detail: string | null;
  silence_detection_enabled: boolean;
  manual_targets: string[];
  manual_layout: MultiStreamLayout;
  track_end_grace_ms: number;
  /** Omitted by daemons without pre-roll. */
  pre_roll_ms?: number;
  /** `null` = daemon default; both omitted by daemons without spool settings. */
  spool_dir?: string | null;
  spool_threshold_mib?: number;
  language: string;
  enrichment_enabled: boolean;
  musicbrainz: boolean;
  lrclib: boolean;
  deezer_itunes: boolean;
  player: PlayerState | null;
  pw_node: NodeState | null;
  virtual_sink: VirtualSinkState;
  track: TrackState | null;
  index_count: number;
};

export type IpcEvent =
  | ({
      type: 'snapshot';
    } & Omit<RecorderSnapshot, 'daemon' | 'error'>)
  | {
      type: 'track_saved';
      entry: RecordedEntry;
      index_count: number;
    }
  | {
      type: 'recent_tracks';
      entries: RecordedEntry[];
      total: number;
    }
  | {
      type: 'streams';
      mpris_players: MprisPlayerInfo[];
      pipewire_nodes: NodeState[];
    }
  | {
      type: 'index_verified';
      removed: number;
      remaining: number;
    }
  | ({
      type: 'audio_levels';
    } & AudioLevels)
  | {
      type: 'recording_split';
      /** Canonical input path; may differ from the `file_path` that was sent. */
      source_path: string;
      outputs: string[];
    }
  | {
      type: 'error';
      message: string;
    };

export type WidgetVisualState =
  | 'recording'
  | 'ready'
  | 'skipped'
  | 'paused'
  | 'offline';

export function initialSnapshot(defaults?: {
  output_dir?: string;
  mpris_player?: string;
  pipewire_target?: string;
  virtual_sink?: boolean;
  enforce_unity_volume?: boolean;
  track_end_grace_ms?: number;
  language?: string;
  recording_enabled?: boolean;
  output_format?: OutputFormat;
  bitrate_kbps?: number;
  enrichment_enabled?: boolean;
  musicbrainz?: boolean;
  lrclib?: boolean;
  deezer_itunes?: boolean;
}): RecorderSnapshot {
  return {
    bit_exact_detail: null,
    bit_exact_status: null,
    bit_exact_strict: false,
    bitrate_kbps: defaults?.bitrate_kbps ?? 320,
    capabilities: [],
    capturing: false,
    daemon: 'starting',
    deezer_itunes: defaults?.deezer_itunes ?? false,
    enforce_unity_volume: defaults?.enforce_unity_volume ?? true,
    enrichment_enabled: defaults?.enrichment_enabled ?? false,
    error: null,
    index_count: 0,
    language: defaults?.language ?? 'en',
    lrclib: defaults?.lrclib ?? true,
    manual_layout: 'separate_channels',
    manual_recording: false,
    manual_targets: [],
    mpris_player: defaults?.mpris_player ?? '',
    musicbrainz: defaults?.musicbrainz ?? true,
    output_dir: defaults?.output_dir ?? '~/Music/Recordings',
    output_format: defaults?.output_format ?? 'flac',
    pipewire_target: defaults?.pipewire_target ?? '',
    player: null,
    pw_node: null,
    recording_enabled: defaults?.recording_enabled ?? true,
    silence_detection_enabled: false,
    track: null,
    track_end_grace_ms: defaults?.track_end_grace_ms ?? 3000,
    virtual_sink: {
      active: false,
      enabled: defaults?.virtual_sink ?? false,
      playback_name: 'PipeWire Recorder Playback',
      playback_node_name: 'pipewire_recorder_capture.playback',
      routed: false,
      sink_name: 'pipewire_recorder_capture'
    }
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isMultiStreamLayout(
  value: unknown
): value is MultiStreamLayout {
  return MULTI_STREAM_LAYOUTS.some((entry) => entry.id === value);
}

function normalizeBitExactStatus(value: unknown): BitExactStatus {
  if (value === 'verified' || value === 'unverified') {
    return value;
  }
  if (!isRecord(value)) {
    return 'unverified';
  }
  if (isRecord(value.clock_resampled)) {
    const { graph_rate, source_rate } = value.clock_resampled;
    if (
      typeof source_rate === 'number' &&
      Number.isFinite(source_rate) &&
      typeof graph_rate === 'number' &&
      Number.isFinite(graph_rate)
    ) {
      return { clock_resampled: { graph_rate, source_rate } };
    }
  }
  if (isRecord(value.bit_depth_reduced)) {
    const { capture_format, source_format } = value.bit_depth_reduced;
    if (
      typeof source_format === 'string' &&
      typeof capture_format === 'string'
    ) {
      return { bit_depth_reduced: { capture_format, source_format } };
    }
  }
  if (isRecord(value.channel_count_changed)) {
    const { capture_channels, source_channels } = value.channel_count_changed;
    if (
      typeof source_channels === 'number' &&
      Number.isFinite(source_channels) &&
      typeof capture_channels === 'number' &&
      Number.isFinite(capture_channels)
    ) {
      return { channel_count_changed: { capture_channels, source_channels } };
    }
  }
  return 'unverified';
}

function normalizeOptionalBitExactStatus(
  value: unknown
): BitExactStatus | null {
  if (value === null || value === undefined) {
    return null;
  }
  return normalizeBitExactStatus(value);
}

function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === 'string');
}

function normalizeChannelSources(value: unknown): ChannelSource[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const sources: ChannelSource[] = [];
  for (const item of value) {
    if (!isRecord(item)) {
      continue;
    }
    const target = typeof item.target === 'string' ? item.target : '';
    const name = typeof item.name === 'string' ? item.name : target;
    const mediaClass =
      typeof item.media_class === 'string' ? item.media_class : '';
    const channels = Array.isArray(item.channels)
      ? item.channels.filter(
          (c): c is number => typeof c === 'number' && Number.isFinite(c)
        )
      : [];
    if (target || name) {
      sources.push({
        channels,
        media_class: mediaClass,
        name,
        target
      });
    }
  }
  return sources;
}

export function normalizeNodeState(value: unknown): NodeState | null {
  if (!isRecord(value)) {
    return null;
  }
  const node = value as Partial<NodeState>;
  return {
    app_name: typeof node.app_name === 'string' ? node.app_name : '',
    binary_name: typeof node.binary_name === 'string' ? node.binary_name : '',
    channels:
      typeof node.channels === 'number' && Number.isFinite(node.channels)
        ? node.channels
        : null,
    id: typeof node.id === 'number' ? node.id : 0,
    is_unity: node.is_unity === true,
    ...(typeof node.media_class === 'string'
      ? { media_class: node.media_class }
      : {}),
    media_name: typeof node.media_name === 'string' ? node.media_name : '',
    mute: node.mute === true,
    native_format:
      typeof node.native_format === 'string' ? node.native_format : null,
    node_name: typeof node.node_name === 'string' ? node.node_name : '',
    sample_rate:
      typeof node.sample_rate === 'number' && Number.isFinite(node.sample_rate)
        ? node.sample_rate
        : null,
    serial: typeof node.serial === 'number' ? node.serial : 0,
    state:
      typeof node.state === 'string' && node.state ? node.state : 'unknown',
    volume: typeof node.volume === 'number' ? node.volume : null
  };
}

function normalizeTrackState(value: unknown): TrackState | null {
  if (!isRecord(value)) {
    return null;
  }
  const track = value as Partial<TrackState>;
  return {
    album: typeof track.album === 'string' ? track.album : '',
    artist: typeof track.artist === 'string' ? track.artist : '',
    bit_depth:
      typeof track.bit_depth === 'number' && Number.isFinite(track.bit_depth)
        ? track.bit_depth
        : 0,
    bit_exact: normalizeBitExactStatus(track.bit_exact),
    captured_ms:
      typeof track.captured_ms === 'number' &&
      Number.isFinite(track.captured_ms)
        ? track.captured_ms
        : 0,
    channels:
      typeof track.channels === 'number' && Number.isFinite(track.channels)
        ? track.channels
        : 0,
    duration_ms:
      typeof track.duration_ms === 'number' &&
      Number.isFinite(track.duration_ms)
        ? track.duration_ms
        : 0,
    layout: isMultiStreamLayout(track.layout) ? track.layout : null,
    ...(typeof track.manual === 'boolean' ? { manual: track.manual } : {}),
    reason: typeof track.reason === 'string' ? track.reason : null,
    ...(typeof track.spool_bytes === 'number' &&
    Number.isFinite(track.spool_bytes)
      ? { spool_bytes: track.spool_bytes }
      : {}),
    sample_rate:
      typeof track.sample_rate === 'number' &&
      Number.isFinite(track.sample_rate)
        ? track.sample_rate
        : 0,
    silent_ms:
      typeof track.silent_ms === 'number' && Number.isFinite(track.silent_ms)
        ? track.silent_ms
        : 0,
    sources: normalizeChannelSources(track.sources),
    status: track.status ?? 'recording',
    stream_silent: track.stream_silent === true,
    title: typeof track.title === 'string' ? track.title : '',
    track_id: typeof track.track_id === 'string' ? track.track_id : ''
  };
}

function normalizeDbfs(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(LEVEL_FLOOR_DBFS, Math.min(0, value))
    : LEVEL_FLOOR_DBFS;
}

function normalizeLevel(value: Record<string, unknown>): Level {
  return {
    clipping: value.clipping === true,
    peak_dbfs: normalizeDbfs(value.peak_dbfs),
    rms_dbfs: normalizeDbfs(value.rms_dbfs),
    ...(value.peak_hold_dbfs === undefined
      ? {}
      : { peak_hold_dbfs: normalizeDbfs(value.peak_hold_dbfs) })
  };
}

function records(list: unknown): Record<string, unknown>[] {
  return Array.isArray(list) ? list.filter(isRecord) : [];
}

/** `sources` is sent only for multi-source recordings; normalized to a string list. */
function normalizeRecordedEntry(entry: Record<string, unknown>): RecordedEntry {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return Object.assign(entry as RecordedEntry, {
    sources: normalizeStringArray(entry.sources)
  });
}

function normalizeAudioLevels(value: Record<string, unknown>): AudioLevels {
  return {
    ...normalizeLevel(value),
    channels: records(value.channels).map((ch, i) =>
      Object.assign(normalizeLevel(ch), {
        index: typeof ch.index === 'number' ? ch.index : i
      })
    ),
    sources: records(value.sources).map((src) =>
      Object.assign(normalizeLevel(src), {
        name: typeof src.name === 'string' ? src.name : '',
        silent: src.silent === true
      })
    )
  };
}

function isIpcEvent(value: unknown): value is IpcEvent {
  if (!isRecord(value) || !('type' in value)) {
    return false;
  }
  switch (value.type) {
    case 'snapshot':
    case 'track_saved':
    case 'recent_tracks':
    case 'streams':
    case 'index_verified':
    case 'audio_levels':
    case 'recording_split':
    case 'error': {
      return true;
    }
    default: {
      return false;
    }
  }
}

export function parseEvent(line: string): IpcEvent | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!isIpcEvent(parsed)) {
      return null;
    }
    if (parsed.type === 'snapshot') {
      return {
        ...parsed,
        bit_exact_detail:
          typeof parsed.bit_exact_detail === 'string'
            ? parsed.bit_exact_detail
            : null,
        bit_exact_status: normalizeOptionalBitExactStatus(
          parsed.bit_exact_status
        ),
        bit_exact_strict: parsed.bit_exact_strict === true,
        capabilities: normalizeStringArray(parsed.capabilities),
        manual_layout: isMultiStreamLayout(parsed.manual_layout)
          ? parsed.manual_layout
          : 'separate_channels',
        manual_recording: parsed.manual_recording === true,
        manual_targets: normalizeStringArray(parsed.manual_targets),
        pre_roll_ms:
          typeof parsed.pre_roll_ms === 'number' &&
          Number.isFinite(parsed.pre_roll_ms)
            ? parsed.pre_roll_ms
            : undefined,
        pw_node: normalizeNodeState(parsed.pw_node),
        silence_detection_enabled: parsed.silence_detection_enabled === true,
        spool_dir:
          typeof parsed.spool_dir === 'string' || parsed.spool_dir === null
            ? parsed.spool_dir || null
            : undefined,
        spool_threshold_mib:
          typeof parsed.spool_threshold_mib === 'number' &&
          Number.isFinite(parsed.spool_threshold_mib)
            ? parsed.spool_threshold_mib
            : undefined,
        track: normalizeTrackState(parsed.track)
      };
    }
    if (parsed.type === 'audio_levels') {
      return { type: 'audio_levels', ...normalizeAudioLevels(parsed) };
    }
    if (parsed.type === 'track_saved') {
      return isRecord(parsed.entry)
        ? { ...parsed, entry: normalizeRecordedEntry(parsed.entry) }
        : null;
    }
    if (parsed.type === 'recent_tracks') {
      return {
        ...parsed,
        entries: (Array.isArray(parsed.entries) ? parsed.entries : [])
          .filter((entry) => isRecord(entry))
          .map((entry) => normalizeRecordedEntry(entry))
      };
    }
    if (parsed.type === 'recording_split') {
      return {
        outputs: normalizeStringArray(parsed.outputs),
        source_path:
          typeof parsed.source_path === 'string' ? parsed.source_path : '',
        type: 'recording_split'
      };
    }
    if (parsed.type === 'streams') {
      const nodes: NodeState[] = [];
      if (Array.isArray(parsed.pipewire_nodes)) {
        for (const raw of parsed.pipewire_nodes) {
          const normalized = normalizeNodeState(raw);
          if (normalized) {
            nodes.push(normalized);
          }
        }
      }
      return {
        ...parsed,
        pipewire_nodes: nodes
      };
    }
    return parsed;
  } catch {
    return null;
  }
}

export function applyEvent(
  current: RecorderSnapshot,
  event: IpcEvent
): RecorderSnapshot {
  switch (event.type) {
    case 'snapshot': {
      return {
        bit_exact_detail: event.bit_exact_detail,
        bit_exact_status: event.bit_exact_status,
        bit_exact_strict: event.bit_exact_strict,
        bitrate_kbps: event.bitrate_kbps,
        capabilities: event.capabilities,
        capturing: event.capturing,
        daemon: 'running',
        deezer_itunes: event.deezer_itunes,
        enforce_unity_volume: event.enforce_unity_volume,
        enrichment_enabled: event.enrichment_enabled,
        error: null,
        index_count: event.index_count,
        language: event.language,
        lrclib: event.lrclib,
        manual_layout: event.manual_layout,
        manual_recording: event.manual_recording,
        manual_targets: event.manual_targets,
        mpris_player: event.mpris_player,
        musicbrainz: event.musicbrainz,
        output_dir: event.output_dir,
        output_format: event.output_format,
        pipewire_target: event.pipewire_target,
        player: event.player,
        pre_roll_ms: event.pre_roll_ms,
        pw_node: event.pw_node,
        recording_enabled: event.recording_enabled,
        silence_detection_enabled: event.silence_detection_enabled,
        spool_dir: event.spool_dir,
        spool_threshold_mib: event.spool_threshold_mib,
        track: event.track,
        track_end_grace_ms: event.track_end_grace_ms,
        virtual_sink: event.virtual_sink
      };
    }
    case 'track_saved': {
      return {
        ...current,
        index_count: event.index_count
      };
    }
    case 'index_verified': {
      return {
        ...current,
        index_count: event.remaining
      };
    }
    case 'error': {
      return {
        ...current,
        error: event.message
      };
    }
    case 'recent_tracks':
    case 'streams':
    case 'audio_levels':
    case 'recording_split':
    default: {
      return current;
    }
  }
}

export function hasCapability(
  snap: RecorderSnapshot | null | undefined,
  capability: string
): boolean {
  return (
    Array.isArray(snap?.capabilities) && snap.capabilities.includes(capability)
  );
}

/** Lossy formats take a bitrate; FLAC and WAV ignore it. */
export function isLossy(format: OutputFormat): boolean {
  return format !== 'flac' && format !== 'wav';
}

export function formatClock(ms: number): string {
  const secs = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export function formatSampleRate(hz: number): string {
  if (!Number.isFinite(hz) || hz <= 0) {
    return '';
  }
  const khz = hz / 1000;
  return `${Number(khz.toFixed(2))} kHz`;
}

export function formatNodeFormat(node: NodeState): string | null {
  const parts: string[] = [];
  if (node.sample_rate !== null && node.sample_rate > 0) {
    parts.push(formatSampleRate(node.sample_rate));
  }
  if (node.channels !== null && node.channels > 0) {
    parts.push(`${node.channels}ch`);
  }
  if (node.native_format) {
    parts.push(node.native_format);
  }
  if (node.state && node.state !== 'unknown') {
    parts.push(node.state);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** Formats 0-based channel indices from the daemon as human 1-based ranges (e.g. `[0, 1]` -> `Ch 1–2`). */
export function formatChannelRange(channels: number[]): string {
  const sorted = [
    ...new Set(channels.filter((c) => Number.isInteger(c) && c >= 0))
  ]
    .toSorted((a, b) => a - b)
    .map((c) => c + 1);
  const [first] = sorted;
  if (first === undefined) {
    return '';
  }
  const ranges: string[] = [];
  let start = first;
  let prev = first;
  for (let i = 1; i < sorted.length; i += 1) {
    const curr = sorted[i];
    if (curr === prev + 1) {
      prev = curr;
    } else {
      ranges.push(start === prev ? String(start) : `${start}–${prev}`);
      start = curr;
      prev = curr;
    }
  }
  ranges.push(start === prev ? String(start) : `${start}–${prev}`);
  return `Ch ${ranges.join(', ')}`;
}

export function formatChannelSource(source: ChannelSource): string {
  const label = source.name || source.target;
  const ch = formatChannelRange(source.channels);
  return ch ? `${ch}: ${label}` : label;
}

export function formatChannelSources(sources: ChannelSource[]): string {
  return sources.map(formatChannelSource).join(' · ');
}

export function formatMultiStreamLayout(layout: MultiStreamLayout): string {
  return (
    MULTI_STREAM_LAYOUTS.find((entry) => entry.id === layout)?.label ??
    'Separate channels'
  );
}

export function formatSilenceWarning(
  silentMs: number,
  language?: string
): string {
  const isGerman = language?.toLowerCase().startsWith('de') === true;
  const base = isGerman ? 'Kein Signal (stumm)' : 'No signal (silent)';
  return silentMs >= 1000
    ? base.replace(/\)$/, ` · ${formatClock(silentMs)})`)
    : base;
}

export function bitExactBadge(snap: RecorderSnapshot): BitExactBadge | null {
  if (!hasCapability(snap, 'bit_exact')) {
    return null;
  }
  const { track } = snap;
  const status: BitExactStatus | null = track
    ? track.bit_exact !== 'unverified'
      ? track.bit_exact
      : (snap.bit_exact_status ?? 'unverified')
    : snap.bit_exact_status;
  if (!status) {
    return null;
  }

  const sampleRate =
    track && track.sample_rate > 0
      ? track.sample_rate
      : (snap.pw_node?.sample_rate ?? 0);
  const bitDepth = track && track.bit_depth > 0 ? track.bit_depth : 0;
  const specParts: string[] = [];
  if (sampleRate > 0) {
    specParts.push(formatSampleRate(sampleRate));
  }
  if (bitDepth > 0) {
    specParts.push(`${bitDepth}-bit`);
  }
  const spec = specParts.join(' / ');

  if (status === 'verified') {
    return {
      label: spec ? `Bit-Exact · ${spec}` : 'Bit-Exact',
      tone: 'ok',
      tooltip:
        snap.bit_exact_detail ||
        'Capture matches source sample rate, bit depth, and channels.'
    };
  }

  if (status === 'unverified') {
    if (!spec && !snap.bit_exact_detail) {
      return null;
    }
    return {
      label: spec || 'Unverified',
      tone: 'muted',
      tooltip:
        snap.bit_exact_detail ||
        'Bit-exact status could not be verified for this stream.'
    };
  }

  const tone: BitExactTone = snap.bit_exact_strict ? 'error' : 'warn';

  if ('clock_resampled' in status) {
    const { graph_rate, source_rate } = status.clock_resampled;
    const src = formatSampleRate(source_rate).replace(/ kHz$/, '');
    const dst = formatSampleRate(graph_rate);
    const advice =
      'Add the source rate to PipeWire default.clock.allowed-rates in pipewire.conf to avoid resampling.';
    return {
      label: src && dst ? `Resampled (${src} → ${dst})` : 'Resampled',
      tone,
      tooltip: snap.bit_exact_detail || advice
    };
  }

  if ('bit_depth_reduced' in status) {
    const { capture_format, source_format } = status.bit_depth_reduced;
    const advice = 'Capture bit depth is lower than the source stream format.';
    return {
      label: `Bit-depth reduced (${source_format} → ${capture_format})`,
      tone,
      tooltip: snap.bit_exact_detail || advice
    };
  }

  const { capture_channels, source_channels } = status.channel_count_changed;
  const advice = 'Capture channel count differs from the source stream.';
  return {
    label: `Channels changed (${source_channels} → ${capture_channels}ch)`,
    tone,
    tooltip: snap.bit_exact_detail || advice
  };
}

/** Builds a backwards-compatible manual recording IPC command, omitting empty optional keys. */
export function buildManualCommand(
  cmd: 'start_manual_recording' | 'toggle_manual_recording',
  options?: ManualRecordingOptions
): Record<string, string | string[]> {
  const payload: Record<string, string | string[]> = { cmd };
  if (options?.layout) {
    payload.layout = options.layout;
  }
  // Targets arrive cleaned: from `set_manual_targets` args or the daemon's own list
  if (options?.targets?.length) {
    payload.targets = options.targets;
  }
  const title = options?.title?.trim();
  if (title) {
    payload.title = title;
  }
  return payload;
}

/**
 * Spawn flags of the pre-roll and spool settings, passed only when not at the
 * daemon default so daemons predating them still start.
 */
export function tuningArgs(
  preRollMs: number,
  spoolDir: string,
  spoolThresholdMib: number
): string[] {
  const args: string[] = [];
  if (preRollMs !== 0) {
    args.push('--pre-roll-ms', String(preRollMs));
  }
  if (spoolDir) {
    args.push('--spool-dir', spoolDir);
  }
  if (spoolThresholdMib !== 64) {
    args.push('--spool-threshold-mib', String(spoolThresholdMib));
  }
  return args;
}

/**
 * Whether a daemon reporting spool settings differs from the plugin's (empty
 * folder = `null`). Daemons that report neither are never out of sync.
 */
export function spoolOutOfSync(
  snap: Pick<RecorderSnapshot, 'spool_dir' | 'spool_threshold_mib'>,
  spoolDir: string,
  thresholdMib: number
): boolean {
  return (
    (snap.spool_dir !== undefined && snap.spool_dir !== (spoolDir || null)) ||
    (snap.spool_threshold_mib !== undefined &&
      snap.spool_threshold_mib !== thresholdMib)
  );
}

/** `set_level_meter` IPC command; `interval_ms` is omitted to use the daemon default. */
export function buildLevelMeterCommand(
  enabled: boolean,
  intervalMs?: number
): Record<string, boolean | number | string> {
  return intervalMs === undefined
    ? { cmd: 'set_level_meter', enabled }
    : { cmd: 'set_level_meter', enabled, interval_ms: Math.round(intervalMs) };
}

/**
 * Applies an `audio_levels` frame. Daemons without peak hold send the idle frame
 * (no audio, every level at the floor) without `sources`, so multi-stream meters
 * keep their rows and drop to the floor instead of switching to per-channel rows.
 */
export function mergeAudioLevels(
  prev: AudioLevels | null,
  next: AudioLevels
): AudioLevels {
  // Daemons with peak hold name the sources in the idle frame too, so `[]` there means single-stream
  const idle =
    next.peak_dbfs <= LEVEL_FLOOR_DBFS &&
    next.sources.length === 0 &&
    next.peak_hold_dbfs === undefined;
  if (!idle || !prev || prev.sources.length === 0) {
    return next;
  }
  const floor: Level = {
    clipping: false,
    peak_dbfs: LEVEL_FLOOR_DBFS,
    rms_dbfs: LEVEL_FLOOR_DBFS
  };
  return {
    ...next,
    sources: prev.sources.map((src) => ({ ...src, ...floor }))
  };
}

/** VU colour band of a peak level: green below -12 dBFS, yellow up to -3, red above. */
export function levelBand(peakDbfs: number): 'ok' | 'warn' | 'hot' {
  return peakDbfs < -12 ? 'ok' : peakDbfs <= -3 ? 'warn' : 'hot';
}

/** Binary size with one decimal, e.g. `1.4 GiB`. */
export function formatBytes(bytes: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return unit === 0 ? `${value} B` : `${value.toFixed(1)} ${units[unit]}`;
}

export function matchesPipeWireTarget(
  target: string,
  node: NodeState
): boolean {
  const needle = target.trim().toLowerCase();
  if (!needle) {
    return false;
  }
  return (
    String(node.serial) === needle ||
    String(node.id) === needle ||
    node.node_name.toLowerCase() === needle ||
    node.app_name.toLowerCase() === needle ||
    node.binary_name.toLowerCase() === needle
  );
}

export function manualTargetId(node: NodeState, isDevice: boolean): string {
  if (isDevice) {
    return node.node_name || String(node.serial);
  }
  return (
    node.node_name || node.app_name || node.binary_name || String(node.serial)
  );
}

export function toggleManualTarget(
  current: string[],
  node: NodeState,
  isDevice: boolean,
  enabled: boolean
): string[] {
  if (!enabled) {
    return current.filter((t) => !matchesPipeWireTarget(t, node));
  }
  if (current.some((t) => matchesPipeWireTarget(t, node))) {
    return current;
  }
  return [...current, manualTargetId(node, isDevice)];
}

export function sameStringList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}

/** Manual sources/layout sent to the daemon but not yet seen in a snapshot; null = nothing pending. */
export type PendingManual = {
  layout: MultiStreamLayout | null;
  targets: string[] | null;
};

/**
 * Keeps pending manual sources/layout over a snapshot so an older snapshot
 * does not flip the panel back; a part the snapshot matches is confirmed.
 */
export function reconcileManual(
  snap: RecorderSnapshot,
  pending: PendingManual
): { pending: PendingManual; snap: RecorderSnapshot } {
  const targets =
    pending.targets !== null &&
    !sameStringList(snap.manual_targets, pending.targets)
      ? pending.targets
      : null;
  const layout =
    pending.layout !== null && snap.manual_layout !== pending.layout
      ? pending.layout
      : null;
  return {
    pending: { layout, targets },
    snap: {
      ...snap,
      ...(targets ? { manual_targets: targets } : {}),
      ...(layout ? { manual_layout: layout } : {})
    }
  };
}

export type TargetPair = {
  mpris_player: string;
  pipewire_target: string;
};

export type TargetSettingKey = 'mprisPlayer' | 'pipewireTarget';

export type TargetSyncDeps = {
  getDaemonTarget: () => TargetPair | null;
  getSetting: (key: TargetSettingKey) => string;
  isRunning: () => boolean;
  onError?: (error: unknown) => void;
  send: (target: TargetPair) => Promise<void>;
  setSetting: (key: TargetSettingKey, value: string) => void;
  startTimer?: (fn: () => void, ms: number) => () => void;
};

export type TargetSync = {
  getDesiredTarget: () => TargetPair;
  onSettingChange: (key: TargetSettingKey, value: string) => void;
  onSnapshot: (target: TargetPair) => void;
  resetDaemon: () => void;
  setTarget: (mprisPlayer: string, pipewireTarget: string) => void;
};

const DEFAULT_ECHO_TIMEOUT_MS = 1000;

function defaultStartTimer(fn: () => void, ms: number): () => void {
  const id = setTimeout(fn, ms);
  return () => {
    clearTimeout(id);
  };
}

export function sameTarget(a: TargetPair, b: TargetPair): boolean {
  return (
    a.mpris_player === b.mpris_player && a.pipewire_target === b.pipewire_target
  );
}

/**
 * Coalesces paired `mprisPlayer` + `pipewireTarget` setting writes into a single
 * atomic `set_target` IPC command, suppressing intermediate echoes from
 * back-to-back `set()` calls and skipping redundant sends when the daemon is
 * already on (or transitioning to) the same target.
 */
export function createTargetSync(deps: TargetSyncDeps): TargetSync {
  const pendingEchoes: Record<TargetSettingKey, string[]> = {
    mprisPlayer: [],
    pipewireTarget: []
  };
  const cancelEchoTimers: Record<TargetSettingKey, (() => void) | null> = {
    mprisPlayer: null,
    pipewireTarget: null
  };
  let pendingTarget: TargetPair | null = null;
  let scheduled = false;

  const startTimer = deps.startTimer ?? defaultStartTimer;

  function cancelEchoTimer(key: TargetSettingKey): void {
    const cancel = cancelEchoTimers[key];
    if (cancel) {
      cancelEchoTimers[key] = null;
      cancel();
    }
  }

  function armEchoTimer(key: TargetSettingKey): void {
    cancelEchoTimer(key);
    cancelEchoTimers[key] = startTimer(() => {
      cancelEchoTimers[key] = null;
      pendingEchoes[key].length = 0;
    }, DEFAULT_ECHO_TIMEOUT_MS);
  }

  function readDesired(): TargetPair {
    const mpris =
      pendingEchoes.mprisPlayer.at(-1) ?? deps.getSetting('mprisPlayer');
    const target =
      pendingEchoes.pipewireTarget.at(-1) ?? deps.getSetting('pipewireTarget');
    return {
      mpris_player: mpris.trim(),
      pipewire_target: target.trim()
    };
  }

  async function flush(): Promise<void> {
    if (!deps.isRunning()) {
      return;
    }
    const next = readDesired();
    const active = pendingTarget ?? deps.getDaemonTarget();
    if (active && sameTarget(active, next)) {
      return;
    }
    pendingTarget = next;
    try {
      await deps.send(next);
    } catch (error) {
      if (pendingTarget && sameTarget(pendingTarget, next)) {
        pendingTarget = null;
      }
      deps.onError?.(error);
    }
  }

  function scheduleFlush(): void {
    if (scheduled) {
      return;
    }
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      void flush();
    });
  }

  function writeSetting(key: TargetSettingKey, value: string): void {
    const queue = pendingEchoes[key];
    const currentValue = queue.at(-1) ?? deps.getSetting(key);
    if (currentValue === value) {
      return;
    }
    queue.push(value);
    try {
      deps.setSetting(key, value);
    } catch (error) {
      queue.pop();
      if (queue.length === 0) {
        cancelEchoTimer(key);
      }
      throw error;
    }
    if (queue.length > 0) {
      armEchoTimer(key);
    }
  }

  return {
    getDesiredTarget: readDesired,
    onSettingChange(key, value) {
      const normalized = value.trim();
      const queue = pendingEchoes[key];
      const idx = queue.indexOf(normalized);
      if (idx !== -1) {
        queue.splice(0, idx + 1);
        if (queue.length === 0) {
          cancelEchoTimer(key);
        }
        return;
      }
      queue.length = 0;
      cancelEchoTimer(key);
      scheduleFlush();
    },
    onSnapshot(target) {
      if (pendingTarget && sameTarget(pendingTarget, target)) {
        pendingTarget = null;
      }
    },
    resetDaemon() {
      pendingTarget = null;
    },
    setTarget(mprisPlayer, pipewireTarget) {
      const player = mprisPlayer.trim();
      const target = pipewireTarget.trim();
      try {
        writeSetting('mprisPlayer', player);
        writeSetting('pipewireTarget', target);
      } finally {
        scheduleFlush();
      }
    }
  };
}

/** Converts PipeWire linear channel volume (`0..1`) to cubic UI slider percent (`0..100`), matching Corona's audio mixer & wpctl. */
export function linearToPercent(linear: number): number {
  const clamped = Math.max(0, Math.min(1, linear));
  return Math.round(Math.cbrt(clamped) * 100);
}

/** Converts cubic UI slider percent (`0..100`) to PipeWire linear channel volume (`0..1`). */
export function percentToLinear(percent: number): number {
  const slider = Math.max(0, Math.min(100, percent)) / 100;
  return slider * slider * slider;
}

export function widgetSummary(snap: RecorderSnapshot | null): {
  state: WidgetVisualState;
  tooltip: string;
} {
  if (!snap || snap.daemon === 'starting') {
    return { state: 'offline', tooltip: 'PipeWire Recorder · Starting…' };
  }
  if (snap.daemon === 'error' || snap.daemon === 'stopped') {
    const detail = snap.error ? ` · ${snap.error}` : '';
    return {
      state: 'offline',
      tooltip: `PipeWire Recorder · Offline${detail}`
    };
  }
  if (snap.manual_recording || snap.track?.manual) {
    const detail = snap.track
      ? ` · ${snap.track.artist} – ${snap.track.title} (${formatClock(snap.track.captured_ms)})`
      : '';
    const sourcesInfo =
      snap.track && snap.track.sources.length > 0
        ? ` · ${formatChannelSources(snap.track.sources)}`
        : '';
    const silentInfo = snap.track?.stream_silent
      ? ` · ${formatSilenceWarning(snap.track.silent_ms, snap.language)}`
      : '';
    return {
      state: 'recording',
      tooltip: `Manual recording${detail}${sourcesInfo}${silentInfo} (middle-click to stop & save)`
    };
  }
  if (!snap.recording_enabled) {
    return {
      state: 'paused',
      tooltip: 'PipeWire Recorder · Paused (right-click to resume)'
    };
  }
  const { track } = snap;
  if (track && track.status === 'recording') {
    const progress =
      track.duration_ms > 0
        ? ` (${formatClock(track.captured_ms)} / ${formatClock(track.duration_ms)})`
        : '';
    const silentInfo = track.stream_silent
      ? ` · ${formatSilenceWarning(track.silent_ms, snap.language)}`
      : '';
    return {
      state: 'recording',
      tooltip: `Recording · ${track.artist} – ${track.title}${progress}${silentInfo}`
    };
  }
  if (track && (track.status === 'skipped' || track.status === 'invalidated')) {
    const label = track.status === 'skipped' ? 'Skipped' : 'Discarded';
    const why = track.reason ? ` (${track.reason})` : '';
    return {
      state: 'skipped',
      tooltip: `${label} · ${track.artist} – ${track.title}${why}`
    };
  }
  if (snap.player) {
    return {
      state: 'ready',
      tooltip: `PipeWire Recorder · Ready (${snap.mpris_player} ${snap.player.status})`
    };
  }
  if (!snap.mpris_player && snap.pipewire_target) {
    return {
      state: 'ready',
      tooltip: `PipeWire Recorder · Ready (${snap.pipewire_target})`
    };
  }
  if (!snap.mpris_player && snap.manual_targets.length > 0) {
    const label =
      snap.manual_targets.length === 1
        ? snap.manual_targets[0]
        : `${snap.manual_targets.length} manual sources`;
    return {
      state: 'ready',
      tooltip: `PipeWire Recorder · Ready (${label})`
    };
  }
  if (!snap.mpris_player) {
    return {
      state: 'ready',
      tooltip: 'PipeWire Recorder · No player selected'
    };
  }
  return {
    state: 'ready',
    tooltip: `PipeWire Recorder · Waiting for ${snap.mpris_player}`
  };
}
