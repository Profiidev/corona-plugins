// Run with `node pipewire-recorder/protocol.test.ts`; throws on the first mismatch.
import {
  type NodeState,
  type TargetPair,
  type TargetSettingKey,
  applyEvent,
  bitExactBadge,
  buildLevelMeterCommand,
  buildManualCommand,
  createTargetSync,
  formatBytes,
  formatChannelRange,
  formatChannelSource,
  formatChannelSources,
  formatClock,
  formatMultiStreamLayout,
  formatNodeFormat,
  formatSampleRate,
  formatSilenceWarning,
  hasCapability,
  initialSnapshot,
  isLossy,
  levelBand,
  linearToPercent,
  mergeAudioLevels,
  parseEvent,
  percentToLinear,
  reconcileManual,
  spoolOutOfSync,
  toggleManualTarget,
  tuningArgs,
  widgetSummary
} from './protocol.ts';

function check(name: string, actual: unknown, expected: unknown): void {
  if (actual !== expected) {
    throw new Error(
      `${name}: expected ${String(expected)}, got ${String(actual)}`
    );
  }
}

function checkJson(name: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) {
    throw new Error(`${name}: expected ${b}, got ${a}`);
  }
}

check('clock zero', formatClock(0), '0:00');
check('clock 65s', formatClock(65_000), '1:05');
check('clock negative', formatClock(-500), '0:00');

check('sample rate 44.1k', formatSampleRate(44_100), '44.1 kHz');
check('sample rate 48k', formatSampleRate(48_000), '48 kHz');
check('sample rate 96k', formatSampleRate(96_000), '96 kHz');
check('sample rate 0', formatSampleRate(0), '');

check('cubic 0%', percentToLinear(0), 0);
check('cubic 50% -> 0.125 linear', percentToLinear(50), 0.125);
check('cubic 100% -> 1 linear', percentToLinear(100), 1);
check('linear 0.125 -> 50%', linearToPercent(0.125), 50);
check('linear 0.02 -> 27%', linearToPercent(0.02), 27);
check('linear 1 -> 100%', linearToPercent(1), 100);

check('parse ignores log line', parseEvent('INFO started daemon'), null);
check('parse ignores unknown type', parseEvent('{"type":"bogus"}'), null);

// #29 level meter
checkJson('level meter on', buildLevelMeterCommand(true, 80), {
  cmd: 'set_level_meter',
  enabled: true,
  interval_ms: 80
});
checkJson('level meter off', buildLevelMeterCommand(false), {
  cmd: 'set_level_meter',
  enabled: false
});
const levelsEvent = parseEvent(
  JSON.stringify({
    channels: [
      { clipping: false, index: 0, peak_dbfs: -12.4, rms_dbfs: -18.7 },
      { clipping: true, index: 1, peak_dbfs: 3, rms_dbfs: 'x' }
    ],
    clipping: true,
    peak_dbfs: -12.4,
    rms_dbfs: -18.7,
    sources: [
      {
        clipping: false,
        name: 'USB Microphone',
        peak_dbfs: -9.1,
        peak_hold_dbfs: -6.5,
        rms_dbfs: -15.2,
        silent: false
      }
    ],
    type: 'audio_levels'
  })
);
if (levelsEvent?.type !== 'audio_levels') {
  throw new Error('audio_levels not parsed');
}
check('levels clipping', levelsEvent.clipping, true);
check('levels peak', levelsEvent.peak_dbfs, -12.4);
check('levels clamp above 0', levelsEvent.channels[1].peak_dbfs, 0);
check('levels bad rms -> floor', levelsEvent.channels[1].rms_dbfs, -120);
check('levels source name', levelsEvent.sources[0].name, 'USB Microphone');
check('levels source peak hold', levelsEvent.sources[0].peak_hold_dbfs, -6.5);
check('levels peak hold optional', 'peak_hold_dbfs' in levelsEvent, false);
check(
  'levels do not touch snapshot',
  applyEvent(initialSnapshot(), levelsEvent).daemon,
  'starting'
);
const idleEvent = parseEvent(
  '{"type":"audio_levels","peak_dbfs":-120,"rms_dbfs":-120,"clipping":false,"channels":[{"index":0,"peak_dbfs":-120,"rms_dbfs":-120,"clipping":false}],"sources":[]}'
);
if (idleEvent?.type !== 'audio_levels') {
  throw new Error('idle audio_levels not parsed');
}
const idleMerged = mergeAudioLevels(levelsEvent, idleEvent);
check('idle keeps source rows', idleMerged.sources[0].name, 'USB Microphone');
check('idle floors source rows', idleMerged.sources[0].peak_dbfs, -120);
check(
  'idle without previous sources stays per-channel',
  mergeAudioLevels(null, idleEvent).sources.length,
  0
);
const idleWithSources = parseEvent(
  '{"type":"audio_levels","peak_dbfs":-120,"rms_dbfs":-120,"peak_hold_dbfs":-200,"clipping":false,"channels":[],"sources":[{"name":"Mic","peak_dbfs":-120,"rms_dbfs":-120,"peak_hold_dbfs":-120,"clipping":false,"silent":true}]}'
);
if (idleWithSources?.type !== 'audio_levels') {
  throw new Error('idle audio_levels with sources not parsed');
}
const idleSingle = parseEvent(
  '{"type":"audio_levels","peak_dbfs":-120,"rms_dbfs":-120,"peak_hold_dbfs":-120,"clipping":false,"channels":[{"index":0,"peak_dbfs":-120,"rms_dbfs":-120,"peak_hold_dbfs":-120,"clipping":false}],"sources":[]}'
);
if (idleSingle?.type !== 'audio_levels') {
  throw new Error('single-stream idle audio_levels not parsed');
}
check(
  'peak-hold idle frame without sources drops stale source rows',
  mergeAudioLevels(levelsEvent, idleSingle).sources.length,
  0
);
check('peak hold clamped to floor', idleWithSources.peak_hold_dbfs, -120);
const idleSourceMerged = mergeAudioLevels(levelsEvent, idleWithSources);
check(
  'idle frame sources replace rows',
  idleSourceMerged.sources[0].name,
  'Mic'
);
check('idle frame source silent', idleSourceMerged.sources[0].silent, true);
check('band green', levelBand(-12.1), 'ok');
check('band yellow', levelBand(-12), 'warn');
check('band yellow top', levelBand(-3), 'warn');
check('band red', levelBand(-2.9), 'hot');

// #28/#31 spawn flags only off the daemon defaults
checkJson('tuning args at defaults', tuningArgs(0, '', 64), []);
checkJson('tuning args changed', tuningArgs(1500, '/spool', 0), [
  '--pre-roll-ms',
  '1500',
  '--spool-dir',
  '/spool',
  '--spool-threshold-mib',
  '0'
]);

// #30 split
const splitEvent = parseEvent(
  '{"type":"recording_split","source_path":"/r/a.flac","outputs":["/r/a - Mic.flac",3]}'
);
checkJson('recording_split parsed', splitEvent, {
  outputs: ['/r/a - Mic.flac'],
  source_path: '/r/a.flac',
  type: 'recording_split'
});

const recentEvent = parseEvent(
  JSON.stringify({
    entries: [
      { file_path: '/r/a.flac', sources: ['Mic', 'Game', 3] },
      { file_path: '/r/b.flac' },
      null
    ],
    type: 'recent_tracks'
  })
);
if (recentEvent?.type !== 'recent_tracks') {
  throw new Error('recent_tracks not parsed');
}
checkJson('recent sources filtered', recentEvent.entries[0].sources, [
  'Mic',
  'Game'
]);
checkJson('recent sources absent -> empty', recentEvent.entries[1].sources, []);
check('recent drops non-objects', recentEvent.entries.length, 2);
const savedEvent = parseEvent(
  JSON.stringify({
    entry: { file_path: '/r/c.flac', sources: ['Mic', 'Game'] },
    index_count: 3,
    type: 'track_saved'
  })
);
if (savedEvent?.type !== 'track_saved') {
  throw new Error('track_saved not parsed');
}
checkJson('track_saved sources', savedEvent.entry.sources, ['Mic', 'Game']);
check(
  'track_saved without entry dropped',
  parseEvent('{"type":"track_saved","index_count":3}'),
  null
);

// Legacy snapshot without any #25/#26/#27 additive fields
const snapLine = JSON.stringify({
  bitrate_kbps: 192,
  capturing: true,
  deezer_itunes: true,
  enforce_unity_volume: true,
  enrichment_enabled: true,
  index_count: 12,
  language: 'de',
  lrclib: false,
  manual_recording: false,
  mpris_player: 'vlc',
  musicbrainz: true,
  output_dir: '/home/user/Music/Recordings',
  output_format: 'opus',
  pipewire_target: 'vlc',
  player: {
    bus: 'org.mpris.MediaPlayer2.vlc',
    status: 'playing',
    volume: 1
  },
  pw_node: {
    app_name: 'VLC',
    binary_name: 'vlc',
    id: 77,
    is_unity: true,
    media_class: 'Stream/Output/Audio',
    media_name: 'VLC',
    mute: false,
    node_name: 'vlc',
    serial: 188,
    volume: 1
  },
  recording_enabled: true,
  track: {
    album: 'Discovery',
    artist: 'Daft Punk',
    captured_ms: 42_000,
    duration_ms: 298_000,
    manual: false,
    reason: null,
    status: 'recording',
    title: 'Digital Love',
    track_id: '/org/mpris/MediaPlayer2/Track/abc'
  },
  track_end_grace_ms: 5000,
  type: 'snapshot',
  virtual_sink: {
    active: true,
    enabled: true,
    playback_name: 'PipeWire Recorder Playback',
    playback_node_name: 'pipewire_recorder_capture.playback',
    routed: true,
    sink_name: 'pipewire_recorder_capture'
  }
});

const parsed = parseEvent(snapLine);
check('parsed type', parsed?.type, 'snapshot');

let snap = initialSnapshot();
if (parsed) {
  snap = applyEvent(snap, parsed);
}
check('daemon running', snap.daemon, 'running');
check('index count', snap.index_count, 12);
check('track title', snap.track?.title, 'Digital Love');
check('output format', snap.output_format, 'opus');
check('bitrate', snap.bitrate_kbps, 192);
check('enrichment', snap.enrichment_enabled, true);
check('fallback', snap.deezer_itunes, true);
check('lrclib', snap.lrclib, false);
check('track end grace', snap.track_end_grace_ms, 5000);
check('language', snap.language, 'de');
check('manual recording default false', snap.manual_recording, false);
check('pw_node media_class', snap.pw_node?.media_class, 'Stream/Output/Audio');
check('opus is lossy', isLossy('opus'), true);
check('wav is lossless', isLossy('wav'), false);

// Legacy safe defaults for #25, #26, #27
checkJson('legacy capabilities default', snap.capabilities, []);
check('legacy hasCapability false', hasCapability(snap, 'bit_exact'), false);
check(
  'hasCapability safe on pre-upgrade persisted snapshot',
  hasCapability({ ...snap, capabilities: undefined }, 'bit_exact'),
  false
);
check('legacy bit_exact_strict default', snap.bit_exact_strict, false);
check('legacy bit_exact_status default', snap.bit_exact_status, null);
check('legacy bit_exact_detail default', snap.bit_exact_detail, null);
check(
  'legacy silence_detection_enabled default',
  snap.silence_detection_enabled,
  false
);
checkJson('legacy manual_targets default', snap.manual_targets, []);
check('legacy manual_layout default', snap.manual_layout, 'separate_channels');
check('legacy pw_node state default', snap.pw_node?.state, 'unknown');
check('legacy pw_node sample_rate default', snap.pw_node?.sample_rate, null);
check('legacy pw_node channels default', snap.pw_node?.channels, null);
check(
  'legacy pw_node native_format default',
  snap.pw_node?.native_format,
  null
);
check(
  'legacy node format line null',
  snap.pw_node ? formatNodeFormat(snap.pw_node) : 'missing',
  null
);
check('legacy track sample_rate default', snap.track?.sample_rate, 0);
check('legacy track channels default', snap.track?.channels, 0);
check('legacy track bit_depth default', snap.track?.bit_depth, 0);
check('legacy track bit_exact default', snap.track?.bit_exact, 'unverified');
check('legacy track stream_silent default', snap.track?.stream_silent, false);
check('legacy track silent_ms default', snap.track?.silent_ms, 0);
checkJson('legacy track sources default', snap.track?.sources, []);
check('legacy track layout default', snap.track?.layout, null);
check('legacy bitExactBadge hidden', bitExactBadge(snap), null);

// Legacy streams event normalization
const legacyStreams = parseEvent(
  JSON.stringify({
    mpris_players: [],
    pipewire_nodes: [
      {
        app_name: 'Firefox',
        binary_name: 'firefox',
        id: 12,
        is_unity: true,
        media_name: 'AudioStream',
        mute: false,
        node_name: 'Firefox',
        serial: 44,
        volume: 1
      }
    ],
    type: 'streams'
  })
);
check('legacy streams parsed', legacyStreams?.type, 'streams');
if (legacyStreams?.type === 'streams') {
  check(
    'legacy stream node state default',
    legacyStreams.pipewire_nodes[0]?.state,
    'unknown'
  );
  check(
    'legacy stream node sample_rate default',
    legacyStreams.pipewire_nodes[0]?.sample_rate,
    null
  );
}

// Full new snapshot (#25 + #26 + #27)
const modernSnapLine = JSON.stringify({
  bit_exact_detail: 'Graph clock locked at 44100 Hz (S16LE, 2ch)',
  bit_exact_status: 'verified',
  bit_exact_strict: true,
  bitrate_kbps: 320,
  capabilities: ['bit_exact', 'silence_detection', 'multi_stream'],
  capturing: true,
  deezer_itunes: false,
  enforce_unity_volume: true,
  enrichment_enabled: false,
  index_count: 42,
  language: 'en',
  lrclib: true,
  manual_layout: 'multi_track',
  manual_recording: true,
  manual_targets: ['alsa_output.speakers', 'alsa_input.usb_mic'],
  mpris_player: '',
  musicbrainz: true,
  output_dir: '/home/user/Music/Recordings',
  output_format: 'flac',
  pipewire_target: 'alsa_output.speakers',
  player: null,
  pre_roll_ms: 750,
  pw_node: {
    app_name: 'Speakers',
    binary_name: '',
    channels: 2,
    id: 55,
    is_unity: true,
    media_class: 'Audio/Sink',
    media_name: 'Built-in Audio',
    mute: false,
    native_format: 'F32P',
    node_name: 'alsa_output.speakers',
    sample_rate: 48_000,
    serial: 55,
    state: 'running',
    volume: 1
  },
  recording_enabled: true,
  silence_detection_enabled: true,
  spool_dir: null,
  spool_threshold_mib: 128,
  track: {
    album: 'Manual Recordings',
    artist: 'Manual',
    bit_depth: 16,
    bit_exact: 'verified',
    captured_ms: 15_000,
    channels: 3,
    duration_ms: 0,
    layout: 'multi_track',
    manual: true,
    reason: null,
    sample_rate: 44_100,
    silent_ms: 4000,
    sources: [
      {
        channels: [0, 1],
        media_class: 'Audio/Sink',
        name: 'Speakers',
        target: 'alsa_output.speakers'
      },
      {
        channels: [2],
        media_class: 'Audio/Source',
        name: 'USB Mic',
        target: 'alsa_input.usb_mic'
      }
    ],
    spool_bytes: 1_503_238_554,
    status: 'recording',
    stream_silent: true,
    title: 'Podcast Ep 1',
    track_id: 'manual-1'
  },
  track_end_grace_ms: 3000,
  type: 'snapshot',
  virtual_sink: {
    active: false,
    enabled: false,
    playback_name: 'PipeWire Recorder Playback',
    playback_node_name: 'pipewire_recorder_capture.playback',
    routed: false,
    sink_name: 'pipewire_recorder_capture'
  }
});

const parsedModern = parseEvent(modernSnapLine);
check('modern snapshot parsed', parsedModern?.type, 'snapshot');
const modernSnap = parsedModern
  ? applyEvent(initialSnapshot(), parsedModern)
  : initialSnapshot();

check('modern has bit_exact', hasCapability(modernSnap, 'bit_exact'), true);
check(
  'modern has silence_detection',
  hasCapability(modernSnap, 'silence_detection'),
  true
);
check(
  'modern has multi_stream',
  hasCapability(modernSnap, 'multi_stream'),
  true
);
check('modern bit_exact_strict', modernSnap.bit_exact_strict, true);
check('modern bit_exact_status', modernSnap.bit_exact_status, 'verified');
check(
  'modern silence_detection_enabled',
  modernSnap.silence_detection_enabled,
  true
);
check('modern manual_layout', modernSnap.manual_layout, 'multi_track');
check('modern spool_bytes', modernSnap.track?.spool_bytes, 1_503_238_554);
check('legacy track omits spool_bytes', snap.track?.spool_bytes, undefined);
check('modern pre_roll_ms', modernSnap.pre_roll_ms, 750);
check('legacy omits pre_roll_ms', snap.pre_roll_ms, undefined);
check('modern spool_dir null = default', modernSnap.spool_dir, null);
check('modern spool_threshold_mib', modernSnap.spool_threshold_mib, 128);
check('legacy omits spool_dir', snap.spool_dir, undefined);
const emptyDirSnap = parseEvent(
  '{"type":"snapshot","spool_dir":"","spool_threshold_mib":64}'
);
check(
  'empty spool_dir = default',
  emptyDirSnap?.type === 'snapshot' ? emptyDirSnap.spool_dir : 'x',
  null
);
check('spool in sync', spoolOutOfSync(modernSnap, '', 128), false);
check('spool threshold differs', spoolOutOfSync(modernSnap, '', 64), true);
check('spool dir differs', spoolOutOfSync(modernSnap, '/s', 128), true);
check(
  'spool dir set matches',
  spoolOutOfSync({ spool_dir: '/s', spool_threshold_mib: 64 }, '/s', 64),
  false
);
check('legacy spool never out of sync', spoolOutOfSync(snap, '/s', 0), false);
check('spool size', formatBytes(1_503_238_554), '1.4 GiB');
check('spool size small', formatBytes(512), '512 B');
check('spool size MiB', formatBytes(5 * 1024 * 1024), '5.0 MiB');
checkJson('modern manual_targets', modernSnap.manual_targets, [
  'alsa_output.speakers',
  'alsa_input.usb_mic'
]);
check(
  'modern pw_node format line',
  modernSnap.pw_node ? formatNodeFormat(modernSnap.pw_node) : null,
  '48 kHz · 2ch · F32P · running'
);
check('modern track sample_rate', modernSnap.track?.sample_rate, 44_100);
check('modern track bit_depth', modernSnap.track?.bit_depth, 16);
check('modern track stream_silent', modernSnap.track?.stream_silent, true);
check('modern track silent_ms', modernSnap.track?.silent_ms, 4000);
check('modern track layout', modernSnap.track?.layout, 'multi_track');
check('modern track sources count', modernSnap.track?.sources.length, 2);

// Bit-exact badge tests
const verifiedBadge = bitExactBadge(modernSnap);
check(
  'verified badge label',
  verifiedBadge?.label,
  'Bit-Exact · 44.1 kHz / 16-bit'
);
check('verified badge tone', verifiedBadge?.tone, 'ok');
check(
  'verified badge tooltip',
  verifiedBadge?.tooltip,
  'Graph clock locked at 44100 Hz (S16LE, 2ch)'
);

const resampledSnap = {
  ...modernSnap,
  bit_exact_detail: 'Graph clock running at 48000 Hz while source is 44100 Hz',
  bit_exact_status: {
    clock_resampled: { graph_rate: 48_000, source_rate: 44_100 }
  },
  bit_exact_strict: false,
  track: modernSnap.track
    ? {
        ...modernSnap.track,
        bit_exact: {
          clock_resampled: { graph_rate: 48_000, source_rate: 44_100 }
        }
      }
    : null
};
const resampledWarn = bitExactBadge(resampledSnap);
check(
  'resampled badge label',
  resampledWarn?.label,
  'Resampled (44.1 → 48 kHz)'
);
check('resampled badge warn tone', resampledWarn?.tone, 'warn');
check(
  'resampled tooltip uses backend detail without duplicating advice',
  resampledWarn?.tooltip,
  'Graph clock running at 48000 Hz while source is 44100 Hz'
);

const resampledNoDetail = bitExactBadge({
  ...resampledSnap,
  bit_exact_detail: null
});
check(
  'resampled tooltip falls back to remediation advice when detail absent',
  resampledNoDetail?.tooltip.includes('default.clock.allowed-rates'),
  true
);

const idleResampledBadge = bitExactBadge({
  ...resampledSnap,
  track: null
});
check(
  'idle bit-exact badge shown without active track',
  idleResampledBadge?.label,
  'Resampled (44.1 → 48 kHz)'
);

const resampledStrict = bitExactBadge({
  ...resampledSnap,
  bit_exact_strict: true
});
check('resampled strict tone error', resampledStrict?.tone, 'error');

const reducedDepthBadge = bitExactBadge({
  ...modernSnap,
  bit_exact_strict: false,
  track: modernSnap.track
    ? {
        ...modernSnap.track,
        bit_exact: {
          bit_depth_reduced: {
            capture_format: 'S16LE',
            source_format: 'S24LE'
          }
        }
      }
    : null
});
check(
  'bit depth reduced label',
  reducedDepthBadge?.label,
  'Bit-depth reduced (S24LE → S16LE)'
);
check('bit depth reduced tone', reducedDepthBadge?.tone, 'warn');

const channelsChangedBadge = bitExactBadge({
  ...modernSnap,
  bit_exact_strict: true,
  track: modernSnap.track
    ? {
        ...modernSnap.track,
        bit_exact: {
          channel_count_changed: {
            capture_channels: 2,
            source_channels: 6
          }
        }
      }
    : null
});
check(
  'channel count changed label',
  channelsChangedBadge?.label,
  'Channels changed (6 → 2ch)'
);
check('channel count changed tone', channelsChangedBadge?.tone, 'error');

// Channel assignment formatting (0-based backend -> 1-based human)
check('channel range stereo', formatChannelRange([0, 1]), 'Ch 1–2');
check('channel range mono', formatChannelRange([2]), 'Ch 3');
check(
  'channel range non-contiguous',
  formatChannelRange([0, 2, 3]),
  'Ch 1, 3–4'
);
check(
  'channel source single',
  formatChannelSource({
    channels: [0, 1],
    media_class: 'Audio/Sink',
    name: 'Speakers',
    target: 'alsa_output.speakers'
  }),
  'Ch 1–2: Speakers'
);
check(
  'channel sources combined',
  formatChannelSources(modernSnap.track?.sources ?? []),
  'Ch 1–2: Speakers · Ch 3: USB Mic'
);
check(
  'layout label separate',
  formatMultiStreamLayout('separate_channels'),
  'Separate channels'
);
check(
  'layout label multi_track',
  formatMultiStreamLayout('multi_track'),
  'Multi-track (.mka)'
);
check(
  'layout label mix_down',
  formatMultiStreamLayout('mix_down'),
  'Stereo mixdown'
);

// Silence warning EN/DE
check(
  'silence warning EN with time',
  formatSilenceWarning(4000, 'en'),
  'No signal (silent · 0:04)'
);
check(
  'silence warning DE with time',
  formatSilenceWarning(4000, 'de'),
  'Kein Signal (stumm · 0:04)'
);
check(
  'silence warning EN short',
  formatSilenceWarning(500, 'en'),
  'No signal (silent)'
);
check(
  'silence warning DE short',
  formatSilenceWarning(500, 'de_DE'),
  'Kein Signal (stumm)'
);

// Manual command builder backwards compatibility
checkJson('manual cmd no args', buildManualCommand('start_manual_recording'), {
  cmd: 'start_manual_recording'
});
checkJson(
  'manual cmd empty optionals omitted',
  buildManualCommand('toggle_manual_recording', {
    targets: [],
    title: '   '
  }),
  { cmd: 'toggle_manual_recording' }
);
checkJson(
  'manual cmd full options',
  buildManualCommand('start_manual_recording', {
    layout: 'multi_track',
    targets: ['alsa_output.speakers', 'alsa_input.usb_mic'],
    title: 'Interview'
  }),
  {
    cmd: 'start_manual_recording',
    layout: 'multi_track',
    targets: ['alsa_output.speakers', 'alsa_input.usb_mic'],
    title: 'Interview'
  }
);

// Pending manual sources/layout over snapshots
{
  const snap = {
    ...initialSnapshot(),
    manual_layout: 'separate_channels' as const,
    manual_targets: ['vlc']
  };
  const stale = reconcileManual(snap, {
    layout: 'mix_down',
    targets: ['vlc', 'mic']
  });
  checkJson('stale snapshot keeps pending targets', stale.snap.manual_targets, [
    'vlc',
    'mic'
  ]);
  check(
    'stale snapshot keeps pending layout',
    stale.snap.manual_layout,
    'mix_down'
  );
  checkJson('stale snapshot stays pending', stale.pending, {
    layout: 'mix_down',
    targets: ['vlc', 'mic']
  });
  const confirmed = reconcileManual(
    { ...snap, manual_targets: ['vlc', 'mic'] },
    { layout: null, targets: ['vlc', 'mic'] }
  );
  checkJson('matching snapshot confirms targets', confirmed.pending, {
    layout: null,
    targets: null
  });
  const layoutOnly = reconcileManual(snap, {
    layout: 'multi_track',
    targets: null
  });
  checkJson(
    'layout-only pending keeps snapshot targets',
    layoutOnly.snap.manual_targets,
    ['vlc']
  );
  check(
    'layout-only pending overlays layout',
    layoutOnly.snap.manual_layout,
    'multi_track'
  );
}

// Multi-select target toggling
const sampleSink: NodeState = {
  app_name: 'Speakers',
  binary_name: '',
  channels: 2,
  id: 55,
  is_unity: true,
  media_class: 'Audio/Sink',
  media_name: 'Speakers',
  mute: false,
  native_format: 'F32P',
  node_name: 'alsa_output.speakers',
  sample_rate: 48_000,
  serial: 55,
  state: 'running',
  volume: 1
};
const sampleApp: NodeState = {
  app_name: 'VLC',
  binary_name: 'vlc',
  channels: 2,
  id: 77,
  is_unity: true,
  media_class: 'Stream/Output/Audio',
  media_name: 'VLC',
  mute: false,
  native_format: 'S16LE',
  node_name: 'VLC media player',
  sample_rate: 44_100,
  serial: 188,
  state: 'running',
  volume: 1
};
checkJson(
  'toggleManualTarget adds sink',
  toggleManualTarget([], sampleSink, true, true),
  ['alsa_output.speakers']
);
checkJson(
  'toggleManualTarget deduplicates existing match',
  toggleManualTarget(['vlc'], sampleApp, false, true),
  ['vlc']
);
checkJson(
  'toggleManualTarget removes matching alias',
  toggleManualTarget(['vlc', 'alsa_output.speakers'], sampleApp, false, false),
  ['alsa_output.speakers']
);

// Existing widgetSummary assertions (must stay backwards-compatible)
const noPlayerWidget = widgetSummary({
  ...snap,
  mpris_player: '',
  pipewire_target: '',
  player: null,
  track: null
});
check('widget no player state', noPlayerWidget.state, 'ready');
check(
  'widget no player tooltip',
  noPlayerWidget.tooltip,
  'PipeWire Recorder · No player selected'
);

const standaloneTargetWidget = widgetSummary({
  ...snap,
  mpris_player: '',
  pipewire_target: 'alsa_input.usb-Blue_Yeti',
  player: null,
  track: null
});
check('widget standalone target state', standaloneTargetWidget.state, 'ready');
check(
  'widget standalone target tooltip',
  standaloneTargetWidget.tooltip,
  'PipeWire Recorder · Ready (alsa_input.usb-Blue_Yeti)'
);

const multiTargetReadyWidget = widgetSummary({
  ...modernSnap,
  manual_recording: false,
  mpris_player: '',
  pipewire_target: '',
  player: null,
  track: null
});
check('widget multi target ready state', multiTargetReadyWidget.state, 'ready');
check(
  'widget multi target ready tooltip',
  multiTargetReadyWidget.tooltip,
  'PipeWire Recorder · Ready (2 manual sources)'
);

const manualWhilePausedWidget = widgetSummary({
  ...snap,
  manual_recording: true,
  recording_enabled: false,
  track: snap.track ? { ...snap.track, manual: true } : null
});
check(
  'widget manual overrides paused state',
  manualWhilePausedWidget.state,
  'recording'
);
check(
  'widget manual overrides paused tooltip',
  manualWhilePausedWidget.tooltip,
  'Manual recording · Daft Punk – Digital Love (0:42) (middle-click to stop & save)'
);

const modernManualWidget = widgetSummary(modernSnap);
check('widget modern manual state', modernManualWidget.state, 'recording');
check(
  'widget modern manual tooltip',
  modernManualWidget.tooltip,
  'Manual recording · Manual – Podcast Ep 1 (0:15) · Ch 1–2: Speakers · Ch 3: USB Mic · No signal (silent · 0:04) (middle-click to stop & save)'
);

const manualNoTrackWidget = widgetSummary({
  ...snap,
  manual_recording: true,
  recording_enabled: false,
  track: null
});
check('widget manual fallback state', manualNoTrackWidget.state, 'recording');
check(
  'widget manual fallback tooltip',
  manualNoTrackWidget.tooltip,
  'Manual recording (middle-click to stop & save)'
);

const recWidget = widgetSummary(snap);
check('widget recording state', recWidget.state, 'recording');
check(
  'widget recording tooltip',
  recWidget.tooltip,
  'Recording · Daft Punk – Digital Love (0:42 / 4:58)'
);

const silentAutoRecWidget = widgetSummary({
  ...snap,
  track: snap.track
    ? {
        ...snap.track,
        silent_ms: 3000,
        stream_silent: true
      }
    : null
});
check(
  'widget silent auto recording state',
  silentAutoRecWidget.state,
  'recording'
);
check(
  'widget silent auto recording tooltip',
  silentAutoRecWidget.tooltip,
  'Recording · Daft Punk – Digital Love (0:42 / 4:58) · Kein Signal (stumm · 0:03)'
);

const pausedWidget = widgetSummary({ ...snap, recording_enabled: false });
check('widget paused state', pausedWidget.state, 'paused');

const skippedWidget = widgetSummary({
  ...snap,
  track: snap.track
    ? {
        ...snap.track,
        reason: 'already recorded',
        status: 'skipped'
      }
    : null
});
check('widget skipped state', skippedWidget.state, 'skipped');
check(
  'widget skipped tooltip',
  skippedWidget.tooltip,
  'Skipped · Daft Punk – Digital Love (already recorded)'
);

const verified = parseEvent(
  '{"type":"index_verified","removed":2,"remaining":10}'
);
if (verified) {
  snap = applyEvent(snap, verified);
}
check('index verified count', snap.index_count, 10);

// Target sync coalescing, echo suppression, and deduplication tests
async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

// 1. Synchronous set() + synchronous onChange() emits a single atomic set_target
{
  const store: Record<TargetSettingKey, string> = {
    mprisPlayer: 'spotify',
    pipewireTarget: 'spotify'
  };
  let daemonTarget: TargetPair | null = {
    mpris_player: 'spotify',
    pipewire_target: 'spotify'
  };
  const sent: TargetPair[] = [];

  const sync = createTargetSync({
    getDaemonTarget: () => daemonTarget,
    getSetting: (key) => store[key],
    isRunning: () => true,
    send: async (target) => {
      sent.push(target);
    },
    setSetting: (key, value) => {
      store[key] = value;
      sync.onSettingChange(key, value);
    }
  });

  sync.setTarget('vlc', 'vlc');
  await flushMicrotasks();

  checkJson('sync onChange emits single atomic set_target', sent, [
    { mpris_player: 'vlc', pipewire_target: 'vlc' }
  ]);

  // Snapshot arrives confirming vlc; clicking vlc again is a no-op
  daemonTarget = { mpris_player: 'vlc', pipewire_target: 'vlc' };
  sync.onSnapshot(daemonTarget);
  sync.setTarget('vlc', 'vlc');
  await flushMicrotasks();
  check(
    'redundant setTarget skipped when daemon already matches',
    sent.length,
    1
  );
}

// 2. Async set() + separate-macrotask onChange() (Corona host write model)
{
  const store: Record<TargetSettingKey, string> = {
    mprisPlayer: 'spotify',
    pipewireTarget: 'spotify'
  };
  const pendingWrites: { key: TargetSettingKey; value: string }[] = [];
  let daemonTarget: TargetPair | null = {
    mpris_player: 'spotify',
    pipewire_target: 'spotify'
  };
  const sent: TargetPair[] = [];

  const sync = createTargetSync({
    getDaemonTarget: () => daemonTarget,
    getSetting: (key) => store[key],
    isRunning: () => true,
    send: async (target) => {
      sent.push(target);
    },
    setSetting: (key, value) => {
      pendingWrites.push({ key, value });
    }
  });

  sync.setTarget('vlc', 'vlc');
  checkJson(
    'getDesiredTarget reflects pending writes before set lands',
    sync.getDesiredTarget(),
    {
      mpris_player: 'vlc',
      pipewire_target: 'vlc'
    }
  );
  await flushMicrotasks();
  checkJson('async set emits single atomic set_target immediately', sent, [
    { mpris_player: 'vlc', pipewire_target: 'vlc' }
  ]);

  // Deliver write #1 (mprisPlayer='vlc' while pipewireTarget is still 'spotify')
  const first = pendingWrites.shift();
  if (!first) {
    throw new Error('expected first pending write');
  }
  store[first.key] = first.value;
  sync.onSettingChange(first.key, first.value);
  await flushMicrotasks();
  check(
    'first async echo does not emit intermediate vlc/spotify',
    sent.length,
    1
  );

  // Deliver write #2 (pipewireTarget='vlc')
  const second = pendingWrites.shift();
  if (!second) {
    throw new Error('expected second pending write');
  }
  store[second.key] = second.value;
  sync.onSettingChange(second.key, second.value);
  await flushMicrotasks();
  check('second async echo does not emit duplicate vlc/vlc', sent.length, 1);

  // Rapid switch back to spotify BEFORE snapshot catches up (daemonTarget still spotify, pendingTarget is vlc)
  sync.setTarget('spotify', 'spotify');
  await flushMicrotasks();
  checkJson(
    'switch back before snapshot is not suppressed by stale daemon snapshot',
    sent,
    [
      { mpris_player: 'vlc', pipewire_target: 'vlc' },
      { mpris_player: 'spotify', pipewire_target: 'spotify' }
    ]
  );

  // Out-of-order snapshot for vlc must not clear pendingTarget=spotify
  daemonTarget = { mpris_player: 'vlc', pipewire_target: 'vlc' };
  sync.onSnapshot(daemonTarget);
  sync.setTarget('spotify', 'spotify');
  await flushMicrotasks();
  check('duplicate spotify while in-flight is skipped', sent.length, 2);

  // Drain pending spotify echoes, then apply an external Corona Settings UI edit
  for (const write of pendingWrites.splice(0)) {
    store[write.key] = write.value;
    sync.onSettingChange(write.key, write.value);
  }
  daemonTarget = { mpris_player: 'spotify', pipewire_target: 'spotify' };
  sync.onSnapshot(daemonTarget);

  store.mprisPlayer = 'firefox';
  sync.onSettingChange('mprisPlayer', 'firefox');
  await flushMicrotasks();
  checkJson('external Corona Settings edit still applies', sent.at(-1), {
    mpris_player: 'firefox',
    pipewire_target: 'spotify'
  });
}

// 3. Back-to-back external onSettingChange in same turn coalesces into one set_target
{
  const store: Record<TargetSettingKey, string> = {
    mprisPlayer: 'spotify',
    pipewireTarget: 'spotify'
  };
  const sent: TargetPair[] = [];
  const sync = createTargetSync({
    getDaemonTarget: () => ({
      mpris_player: 'spotify',
      pipewire_target: 'spotify'
    }),
    getSetting: (key) => store[key],
    isRunning: () => true,
    send: async (target) => {
      sent.push(target);
    },
    setSetting: (key, value) => {
      store[key] = value;
    }
  });

  store.mprisPlayer = 'mpv';
  sync.onSettingChange('mprisPlayer', 'mpv');
  store.pipewireTarget = 'mpv';
  sync.onSettingChange('pipewireTarget', 'mpv');
  await flushMicrotasks();

  checkJson(
    'back-to-back external onChange coalesces into one set_target',
    sent,
    [{ mpris_player: 'mpv', pipewire_target: 'mpv' }]
  );
}

// 4. Offline daemon persists settings without sending; failed send clears pendingTarget for retry
function createFakeTimers(): {
  activeCount: () => number;
  fireAll: () => void;
  startTimer: (fn: () => void, ms: number) => () => void;
} {
  const active = new Set<() => void>();
  return {
    activeCount: () => active.size,
    fireAll: () => {
      const callbacks = [...active];
      active.clear();
      for (const fn of callbacks) {
        fn();
      }
    },
    startTimer: (fn) => {
      active.add(fn);
      return () => {
        active.delete(fn);
      };
    }
  };
}

{
  const timers = createFakeTimers();
  const store: Record<TargetSettingKey, string> = {
    mprisPlayer: 'spotify',
    pipewireTarget: 'spotify'
  };
  let running = false;
  let shouldFail = true;
  const sent: TargetPair[] = [];
  const errors: unknown[] = [];

  const sync = createTargetSync({
    getDaemonTarget: () => null,
    getSetting: (key) => store[key],
    isRunning: () => running,
    onError: (err) => {
      errors.push(err);
    },
    send: async (target) => {
      if (shouldFail) {
        throw new Error('broken pipe');
      }
      sent.push(target);
    },
    setSetting: (key, value) => {
      store[key] = value;
    },
    startTimer: timers.startTimer
  });

  sync.setTarget('vlc', 'vlc');
  await flushMicrotasks();
  check('offline setTarget persists mprisPlayer', store.mprisPlayer, 'vlc');
  check(
    'offline setTarget persists pipewireTarget',
    store.pipewireTarget,
    'vlc'
  );
  check('offline setTarget sends no IPC', sent.length, 0);

  running = true;
  sync.setTarget('vlc', 'vlc');
  await flushMicrotasks();
  check('failed send reports error', errors.length, 1);

  shouldFail = false;
  sync.setTarget('vlc', 'vlc');
  await flushMicrotasks();
  checkJson('retry after send failure succeeds', sent, [
    { mpris_player: 'vlc', pipewire_target: 'vlc' }
  ]);
}

// 5. A -> B -> A where host coalesces writes and emits 0 echoes: timer expiry reconciles & external edit applies
{
  const timers = createFakeTimers();
  const store: Record<TargetSettingKey, string> = {
    mprisPlayer: 'spotify',
    pipewireTarget: 'spotify'
  };
  let daemonTarget: TargetPair | null = {
    mpris_player: 'spotify',
    pipewire_target: 'spotify'
  };
  const sent: TargetPair[] = [];

  const sync = createTargetSync({
    getDaemonTarget: () => daemonTarget,
    getSetting: (key) => store[key],
    isRunning: () => true,
    send: async (target) => {
      sent.push(target);
    },
    setSetting: () => {
      // Host coalesces spotify -> vlc -> spotify as a no-op and emits 0 echoes
    },
    startTimer: timers.startTimer
  });

  sync.setTarget('vlc', 'vlc');
  await flushMicrotasks();
  sync.setTarget('spotify', 'spotify');
  await flushMicrotasks();
  daemonTarget = { mpris_player: 'spotify', pipewire_target: 'spotify' };
  sync.onSnapshot(daemonTarget);

  check('echo timers armed for both keys', timers.activeCount(), 2);
  timers.fireAll();
  check('echo timers cleared after expiry', timers.activeCount(), 0);
  checkJson(
    'getDesiredTarget matches getSetting after A->B->A expiry',
    sync.getDesiredTarget(),
    { mpris_player: 'spotify', pipewire_target: 'spotify' }
  );

  // Subsequent external Settings UI edit to 'vlc' must NOT be swallowed by stale echoes
  store.mprisPlayer = 'vlc';
  sync.onSettingChange('mprisPlayer', 'vlc');
  store.pipewireTarget = 'vlc';
  sync.onSettingChange('pipewireTarget', 'vlc');
  await flushMicrotasks();
  checkJson(
    'external edit to vlc delivered after A->B->A 0-echo expiry',
    sent.at(-1),
    { mpris_player: 'vlc', pipewire_target: 'vlc' }
  );
}

// 6. A -> B -> A where host only echoes 'vlc' (drops 'spotify'): timer expiry clears remaining stale echo
{
  const timers = createFakeTimers();
  const store: Record<TargetSettingKey, string> = {
    mprisPlayer: 'spotify',
    pipewireTarget: 'spotify'
  };
  let daemonTarget: TargetPair | null = {
    mpris_player: 'spotify',
    pipewire_target: 'spotify'
  };
  const sent: TargetPair[] = [];

  const sync = createTargetSync({
    getDaemonTarget: () => daemonTarget,
    getSetting: (key) => store[key],
    isRunning: () => true,
    send: async (target) => {
      sent.push(target);
    },
    setSetting: () => {},
    startTimer: timers.startTimer
  });

  sync.setTarget('vlc', 'vlc');
  await flushMicrotasks();
  sync.setTarget('spotify', 'spotify');
  await flushMicrotasks();
  daemonTarget = { mpris_player: 'spotify', pipewire_target: 'spotify' };
  sync.onSnapshot(daemonTarget);

  // Only the intermediate 'vlc' echo arrives; 'spotify' echo is suppressed by host
  sync.onSettingChange('mprisPlayer', 'vlc');
  sync.onSettingChange('pipewireTarget', 'vlc');
  await flushMicrotasks();
  check('partial vlc echo did not trigger extra send', sent.length, 2);
  check(
    'timers still armed for remaining spotify echoes',
    timers.activeCount(),
    2
  );

  timers.fireAll();
  checkJson(
    'getDesiredTarget reconciles to store after partial-echo expiry',
    sync.getDesiredTarget(),
    { mpris_player: 'spotify', pipewire_target: 'spotify' }
  );

  store.mprisPlayer = 'vlc';
  sync.onSettingChange('mprisPlayer', 'vlc');
  await flushMicrotasks();
  checkJson(
    'external edit to vlc delivered after partial-echo expiry',
    sent.at(-1),
    { mpris_player: 'vlc', pipewire_target: 'spotify' }
  );
}

// 7. No-echo setSetting followed by expiry + external edit
{
  const timers = createFakeTimers();
  const store: Record<TargetSettingKey, string> = {
    mprisPlayer: 'spotify',
    pipewireTarget: 'spotify'
  };
  let daemonTarget: TargetPair | null = {
    mpris_player: 'spotify',
    pipewire_target: 'spotify'
  };
  const sent: TargetPair[] = [];

  const sync = createTargetSync({
    getDaemonTarget: () => daemonTarget,
    getSetting: (key) => store[key],
    isRunning: () => true,
    send: async (target) => {
      sent.push(target);
    },
    setSetting: () => {
      // Write dropped / no echo emitted, store stays 'spotify'
    },
    startTimer: timers.startTimer
  });

  sync.setTarget('vlc', 'vlc');
  await flushMicrotasks();
  daemonTarget = { mpris_player: 'vlc', pipewire_target: 'vlc' };
  sync.onSnapshot(daemonTarget);

  timers.fireAll();
  checkJson(
    'no-echo setSetting reconciles getDesiredTarget back to store on expiry',
    sync.getDesiredTarget(),
    { mpris_player: 'spotify', pipewire_target: 'spotify' }
  );

  store.mprisPlayer = 'mpv';
  sync.onSettingChange('mprisPlayer', 'mpv');
  await flushMicrotasks();
  checkJson('external edit after no-echo expiry is delivered', sent.at(-1), {
    mpris_player: 'mpv',
    pipewire_target: 'spotify'
  });
}

// 8. Partial write failure still flushes first key + trims untrimmed setTarget inputs
{
  const timers = createFakeTimers();
  const store: Record<TargetSettingKey, string> = {
    mprisPlayer: 'spotify',
    pipewireTarget: 'spotify'
  };
  const sent: TargetPair[] = [];

  const sync = createTargetSync({
    getDaemonTarget: () => ({
      mpris_player: 'spotify',
      pipewire_target: 'spotify'
    }),
    getSetting: (key) => store[key],
    isRunning: () => true,
    send: async (target) => {
      sent.push(target);
    },
    setSetting: (key, value) => {
      if (key === 'pipewireTarget') {
        throw new Error('pipewireTarget rejected');
      }
      store[key] = value;
    },
    startTimer: timers.startTimer
  });

  let threw = false;
  try {
    sync.setTarget('  vlc  ', '  mpv  ');
  } catch {
    threw = true;
  }
  check('partial write failure rethrows error', threw, true);
  check(
    'first setting written trimmed before failure',
    store.mprisPlayer,
    'vlc'
  );
  check(
    'failed setting rolled back in desired target',
    sync.getDesiredTarget().pipewire_target,
    'spotify'
  );
  await flushMicrotasks();
  checkJson(
    'partial write failure still flushes succeeded setting to daemon',
    sent,
    [{ mpris_player: 'vlc', pipewire_target: 'spotify' }]
  );

  // Echo for the trimmed first write consumes cleanly and cancels its timer
  sync.onSettingChange('mprisPlayer', ' vlc ');
  check('trimmed echo cancels echo timer', timers.activeCount(), 0);
}
