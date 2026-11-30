// Run with `node pipewire-recorder/protocol.test.ts`; throws on the first mismatch.
import {
  applyEvent,
  formatClock,
  initialSnapshot,
  isLossy,
  linearToPercent,
  parseEvent,
  percentToLinear,
  widgetSummary
} from './protocol.ts';

function check(name: string, actual: unknown, expected: unknown): void {
  if (actual !== expected) {
    throw new Error(
      `${name}: expected ${String(expected)}, got ${String(actual)}`
    );
  }
}

check('clock zero', formatClock(0), '0:00');
check('clock 65s', formatClock(65_000), '1:05');
check('clock negative', formatClock(-500), '0:00');

check('cubic 0%', percentToLinear(0), 0);
check('cubic 50% -> 0.125 linear', percentToLinear(50), 0.125);
check('cubic 100% -> 1 linear', percentToLinear(100), 1);
check('linear 0.125 -> 50%', linearToPercent(0.125), 50);
check('linear 0.02 -> 27%', linearToPercent(0.02), 27);
check('linear 1 -> 100%', linearToPercent(1), 100);

check('parse ignores log line', parseEvent('INFO started daemon'), null);
check('parse ignores unknown type', parseEvent('{"type":"bogus"}'), null);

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
