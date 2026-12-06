import {
  type Color,
  type Context,
  type Element,
  type Entity,
  type Props,
  View,
  type ViewClass,
  div
} from 'corona/kit';
import {
  Slider,
  SliderIndicator,
  SliderState,
  SliderThumb,
  SliderTrack,
  type SliderValue,
  type Theme,
  h_flex,
  v_flex
} from 'corona/base';
import {
  Button,
  Checkbox,
  Icon,
  Input,
  InputState,
  NumberInput,
  Select,
  Switch,
  Tab,
  TabBar
} from 'corona/component';
import { type Value, call } from 'corona/plugin';
import { type Settings, get } from 'corona/settings';
import { closePanel, isPanelOpen } from 'corona/surface';
import {
  type AudioNode,
  listStreams,
  setMute,
  setVolume
} from 'corona/pipewire';
import {
  type BitExactBadge,
  LEVEL_FLOOR_DBFS,
  type Level,
  MULTI_STREAM_LAYOUTS,
  type NodeState,
  type RecorderSnapshot,
  type TrackState,
  bitExactBadge,
  formatBytes,
  formatChannelSource,
  formatClock,
  formatMultiStreamLayout,
  formatNodeFormat,
  formatSilenceWarning,
  hasCapability,
  isLossy,
  isMultiStreamLayout,
  levelBand,
  linearToPercent,
  matchesPipeWireTarget,
  percentToLinear
} from './protocol.ts';
import {
  audioLevels,
  enriching,
  message,
  recentTracks,
  snapshot,
  splitting,
  streams
} from './state.ts';
import {
  ONLINE_DOT,
  RECORDING_DOT,
  WARNING_DOT,
  dot,
  recordIcon,
  tintedBg
} from './ui.ts';

const TABS = ['Live', 'Recent', 'Streams'];

const FORMATS = [
  { id: 'flac', label: 'FLAC (lossless)' },
  { id: 'wav', label: 'WAV (lossless)' },
  { id: 'mp3', label: 'MP3' },
  { id: 'opus', label: 'Opus' },
  { id: 'ogg', label: 'Ogg Vorbis' },
  { id: 'm4a', label: 'M4A (AAC)' }
];

const LANGUAGES = [
  { id: 'auto', label: 'System' },
  { id: 'en', label: 'English' },
  { id: 'de', label: 'Deutsch' }
];

/** Live status, listening loopback volume, recent FLAC recordings, and stream selection. */
export default class Panel extends View {
  declare private tab: number;
  declare private page: 'main' | 'settings';
  declare private playerInput: InputState;
  declare private targetInput: InputState;
  declare private manualTitleInput: InputState;
  declare private bitrateInput: InputState;
  declare private recheckDaysInput: InputState;
  declare private graceInput: InputState;
  declare private preRollInput: InputState;
  declare private spoolThresholdInput: InputState;
  declare private spoolDirInput: InputState;
  declare private busy: Set<string>;
  declare private volume: SliderState;
  declare private dragging: boolean;
  declare private meter: Entity;
  declare private meterWanted: boolean;

  public init(_props: Props | undefined, cx: Context): void {
    this.tab = 0;
    this.page = 'main';
    this.busy = new Set();
    this.dragging = false;
    // `Context.new` is typed as a construct signature in corona.d.ts; at runtime it is the `cx.new(Class)` method
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    this.meter = (cx as unknown as { new: (Class: ViewClass) => Entity }).new(
      LevelMeter
    );
    this.meterWanted = false;

    this.playerInput = InputState('vlc', get('mprisPlayer'));
    this.targetInput = InputState('vlc', get('pipewireTarget'));
    this.manualTitleInput = InputState('Optional title', '');
    const commitTarget = (_e: unknown, cx: Context): void => {
      // Saved atomically as settings, so a change sticks while offline without splitting `set_target`
      const mprisPlayer = this.playerInput.value().trim();
      const pipewireTarget = this.targetInput.value().trim();
      if (
        mprisPlayer === get('mprisPlayer') &&
        pipewireTarget === get('pipewireTarget')
      ) {
        return;
      }
      this.run(
        'setTarget',
        { allowEmpty: true, mprisPlayer, pipewireTarget, silent: true },
        cx
      );
    };
    for (const input of [this.playerInput, this.targetInput]) {
      input.on('submit', commitTarget);
      input.on('blur', commitTarget);
    }

    this.bitrateInput = numberState(32, 1024, 32, get('bitrateKbps'));
    this.recheckDaysInput = numberState(0, 365, 1, get('enrichRecheckDays'));
    this.graceInput = numberState(0, 30_000, 500, get('trackEndGraceMs'));
    this.commitNumber(this.bitrateInput, 'bitrateKbps', 32, 1024);
    this.commitNumber(this.recheckDaysInput, 'enrichRecheckDays', 0, 365);
    this.commitNumber(this.graceInput, 'trackEndGraceMs', 0, 30_000);
    this.preRollInput = numberState(0, 5000, 250, get('preRollMs'));
    this.commitNumber(this.preRollInput, 'preRollMs', 0, 5000);
    this.spoolThresholdInput = numberState(
      0,
      4096,
      16,
      get('spoolThresholdMib')
    );
    this.commitNumber(this.spoolThresholdInput, 'spoolThresholdMib', 0, 4096);
    this.spoolDirInput = InputState('default', get('spoolDir'));
    const commitSpoolDir = (_e: unknown, cx: Context): void => {
      this.setSetting('spoolDir', this.spoolDirInput.value().trim(), cx);
    };
    this.spoolDirInput.on('submit', commitSpoolDir);
    this.spoolDirInput.on('blur', commitSpoolDir);

    this.volume = SliderState.new({ max: 100, min: 0, value: 100 });
    this.volume.on('change', (val) => {
      this.dragging = true;
      const node = this.loopbackNode(snapshot());
      if (node) {
        try {
          setVolume(node.id, percentToLinear(single(val)));
        } catch (error) {
          console.warn(`pipewire-recorder: setVolume: ${String(error)}`);
        }
      }
    });
    this.volume.on('release', (val) => {
      this.dragging = false;
      const node = this.loopbackNode(snapshot());
      if (node) {
        try {
          setVolume(node.id, percentToLinear(single(val)));
        } catch (error) {
          console.warn(`pipewire-recorder: setVolume: ${String(error)}`);
        }
      }
    });

    void cx.spawn(async () => {
      await call('getRecent', { limit: 25 }).catch((): null => null);
      await call('refreshStreams').catch((): null => null);
    });
  }

  public render(cx: Context): Element {
    const theme = cx.theme();
    const snap = snapshot();
    const status = message();
    const loopback = this.loopbackNode(snap);

    // Meter frames only while the panel is open; the service sends them once the daemon supports it
    const open = isPanelOpen('main');
    if (open !== this.meterWanted) {
      this.meterWanted = open;
      void call('setLevelMeter', { enabled: open }).catch((): null => null);
    }

    if (loopback && !this.dragging) {
      const pct = linearToPercent(loopback.volume);
      if (single(this.volume.value()) !== pct) {
        this.volume.set_value(pct);
      }
    }

    const root = v_flex()
      .size_full()
      .p_2()
      .gap_3()
      .child(this.header(snap, theme));

    if (this.page === 'settings') {
      root.child(
        scroll('pwr-settings').children(this.settingsPage(snap, theme))
      );
      return this.withStatus(root, status, theme);
    }

    root.child(
      new TabBar('pwr-tabs')
        .flex_none()
        .self_start()
        .variant('segmented')
        .selected_index(this.tab)
        .on_change((index, cx) => {
          this.tab = index;
          if (index === 1) {
            this.run('getRecent', { limit: 25 }, cx);
          } else if (index === 2) {
            this.run('refreshStreams', null, cx);
          }
          cx.notify();
        })
        .children(TABS.map((label) => new Tab().cursor_pointer().label(label)))
    );

    if (!snap || snap.daemon === 'starting') {
      root.child(empty(theme, 'Starting pipewire-recorder…'));
    } else if (snap.daemon === 'error' || snap.daemon === 'stopped') {
      root.child(this.offlineCard(snap, theme));
    } else {
      root.child(
        scroll('pwr-tab').children(
          this.tab === 0
            ? this.liveTab(snap, loopback, theme)
            : this.tab === 1
              ? this.recentTab(snap, theme)
              : this.streamsTab(snap, theme)
        )
      );
    }

    return this.withStatus(root, status, theme);
  }

  private withStatus(
    root: Element<'div'>,
    status: string | null,
    theme: Theme
  ): Element {
    if (status) {
      root.child(
        div()
          .flex_none()
          .px_0p5()
          .text_xs()
          .font_family(theme.typography.mono)
          .text_color(theme.muted_foreground)
          .truncate()
          .child(status)
      );
    }

    return root;
  }

  private openSettings(cx: Context): void {
    // Settings may have changed in the settings app since the inputs were filled
    this.playerInput.set_value(get('mprisPlayer'));
    this.targetInput.set_value(get('pipewireTarget'));
    this.bitrateInput.set_value(String(get('bitrateKbps')));
    this.recheckDaysInput.set_value(String(get('enrichRecheckDays')));
    this.graceInput.set_value(String(get('trackEndGraceMs')));
    this.preRollInput.set_value(String(get('preRollMs')));
    this.spoolThresholdInput.set_value(String(get('spoolThresholdMib')));
    this.spoolDirInput.set_value(get('spoolDir'));
    this.page = 'settings';
    cx.notify();
  }

  private commitNumber(
    input: InputState,
    key:
      | 'bitrateKbps'
      | 'enrichRecheckDays'
      | 'trackEndGraceMs'
      | 'preRollMs'
      | 'spoolThresholdMib',
    min: number,
    max: number
  ): void {
    const commit = (_e: unknown, cx: Context): void => {
      const raw = input.value().trim();
      const parsed = raw ? Number(raw) : Number.NaN;
      if (!Number.isFinite(parsed)) {
        input.set_value(String(get(key)));
        return;
      }
      const value = Math.max(min, Math.min(max, Math.round(parsed)));
      input.set_value(String(value));
      this.setSetting(key, value, cx);
    };
    input.on('submit', commit);
    input.on('blur', commit);
  }

  private setSetting(key: keyof Settings, value: Value, cx: Context): void {
    if (get(key) !== value) {
      this.run('setSetting', { key, value }, cx);
    }
  }

  private switchRow(
    theme: Theme,
    key: keyof Settings,
    title: string,
    desc: string
  ): Element {
    return row(
      theme,
      title,
      desc,
      new Switch(`pwr-set-${key}`)
        .size('small')
        .checked(get(key) === true)
        .on_change((on, cx) => this.setSetting(key, on, cx))
    );
  }

  private settingsPage(snap: RecorderSnapshot | null, theme: Theme): Element[] {
    const running = snap?.daemon === 'running';
    const outputDir = running ? snap.output_dir : get('outputDir');
    const format = get('outputFormat');
    const bitrateDesc = !isLossy(format)
      ? 'Ignored for lossless formats'
      : running && snap.bitrate_kbps !== get('bitrateKbps')
        ? `Clamped by the codec to ${snap.bitrate_kbps} kbps`
        : 'Target bitrate of lossy formats';
    const isEnriching = enriching();
    const qualityRows: Element[] = [];
    if (running && hasCapability(snap, 'bit_exact')) {
      qualityRows.push(
        row(
          theme,
          'Strict bit-exact mode',
          'Reject takes when resampled or bit depth is reduced',
          new Switch('pwr-set-bit-exact-strict')
            .size('small')
            .checked(snap.bit_exact_strict)
            .on_change((on, cx) =>
              this.run('setBitExactStrict', { enabled: on }, cx)
            )
        )
      );
    }
    if (running && hasCapability(snap, 'silence_detection')) {
      qualityRows.push(
        row(
          theme,
          'Silent stream detection',
          'Discard silent automatic takes; warn in manual mode',
          new Switch('pwr-set-silence-detection')
            .size('small')
            .checked(snap.silence_detection_enabled)
            .on_change((on, cx) =>
              this.run('setSilenceDetection', { enabled: on }, cx)
            )
        )
      );
    }

    const sections: Element[] = [
      section(
        theme,
        'Recording',
        group(theme, [
          this.switchRow(
            theme,
            'autoStart',
            'Start automatically',
            'Record as soon as the recorder starts'
          ),
          this.switchRow(
            theme,
            'notifyOnSave',
            'Save notifications',
            'Show a desktop notification when a track is saved'
          ),
          this.switchRow(
            theme,
            'hideWhenIdle',
            'Hide bar button when idle',
            'Show the bar button only while recording'
          )
        ])
      ),
      section(
        theme,
        'Output',
        group(theme, [
          h_flex()
            .items_center()
            .gap_2()
            .child(text(theme, 'Output folder', outputDir))
            .child(
              iconButton('pwr-copy-dir', 'icons/copy.svg', 'Copy path')
                .ghost()
                .on_click((_e, cx) => {
                  cx.write_to_clipboard(outputDir);
                })
            )
            .child(
              new Button('pwr-pick-dir')
                .cursor_pointer()
                .outline()
                .size('small')
                .label('Choose')
                .on_click((_e, cx) => this.run('pickOutputDir', null, cx))
            ),
          row(
            theme,
            'Format',
            isLossy(format) ? 'Lossy, needs ffmpeg' : 'Lossless',
            new Select(
              'pwr-format',
              () => FORMATS,
              (r) => div().child(r.label),
              (id, cx) => this.setSetting('outputFormat', id, cx)
            )
              .w_40()
              .value(format)
          ),
          row(
            theme,
            'Bitrate (kbps)',
            bitrateDesc,
            new NumberInput(this.bitrateInput).w_32().disabled(!isLossy(format))
          )
        ])
      ),
      section(
        theme,
        'Source',
        group(theme, [
          row(
            theme,
            'MPRIS player',
            'D-Bus player name, e.g. firefox, vlc',
            new Input(this.playerInput).w_40()
          ),
          row(
            theme,
            'PipeWire stream',
            'App, binary, node name or serial',
            new Input(this.targetInput).w_40()
          ),
          div()
            .text_xs()
            .text_color(theme.muted_foreground)
            .child('Or click a detected player on the Streams tab.')
        ])
      ),
      section(
        theme,
        'Volume',
        group(theme, [
          this.switchRow(
            theme,
            'virtualSink',
            'Virtual capture sink',
            'Record at 100%, listen through a separate loopback'
          ),
          this.switchRow(
            theme,
            'enforceUnityVolume',
            'Enforce 100% stream volume',
            'Reset volume at track start, discard attenuated takes'
          )
        ])
      ),
      ...(qualityRows.length > 0
        ? [section(theme, 'Capture quality', group(theme, qualityRows))]
        : []),
      section(
        theme,
        'Metadata',
        group(theme, [
          this.switchRow(
            theme,
            'enrichment',
            'Online enrichment',
            'Genre, date, ISRC, lyrics and covers for new tracks'
          ),
          this.switchRow(
            theme,
            'enrichMusicbrainz',
            'MusicBrainz',
            'Tags, genre and cover art (Cover Art Archive)'
          ),
          this.switchRow(
            theme,
            'enrichLyrics',
            'LRCLIB lyrics',
            'Synced and plain lyrics'
          ),
          this.switchRow(
            theme,
            'enrichFallback',
            'Deezer/iTunes fallback',
            'Fills genre, date, ISRC and covers MusicBrainz missed'
          ),
          row(
            theme,
            'Recheck interval (days)',
            'Re-query checked tracks after N days; 0 = off',
            new NumberInput(this.recheckDaysInput).w_32()
          ),
          v_flex()
            .gap_2()
            .child(
              text(
                theme,
                'Enrich recorded tracks',
                'Tags, genre, lyrics, covers, ReplayGain'
              )
            )
            .child(
              h_flex()
                .items_center()
                .justify_end()
                .gap_2()
                .child(
                  new Button('pwr-enrich-force')
                    .cursor_pointer()
                    .ghost()
                    .size('small')
                    .label('Overwrite')
                    .tooltip('Replace existing tags, covers and ReplayGain')
                    .disabled(isEnriching)
                    .on_click((_e, cx) =>
                      this.run('enrichLibrary', { mode: 'force' }, cx)
                    )
                )
                .child(
                  new Button('pwr-enrich-recheck')
                    .cursor_pointer()
                    .ghost()
                    .size('small')
                    .label('Recheck')
                    .tooltip(
                      'Re-query missing fields for already checked tracks'
                    )
                    .disabled(isEnriching)
                    .on_click((_e, cx) =>
                      this.run('enrichLibrary', { mode: 'recheck' }, cx)
                    )
                )
                .child(
                  new Button('pwr-enrich')
                    .cursor_pointer()
                    .outline()
                    .size('small')
                    .label('Enrich')
                    .loading(isEnriching)
                    .on_click((_e, cx) =>
                      this.run('enrichLibrary', { mode: 'default' }, cx)
                    )
                )
            )
        ])
      ),
      section(
        theme,
        'Advanced',
        group(theme, [
          row(
            theme,
            'Track end grace (ms)',
            'Jump back near the end ends it; 0 = off',
            new NumberInput(this.graceInput).w_32()
          ),
          row(
            theme,
            'Pre-roll (ms)',
            'Audio kept for late-announced tracks; 0 = off',
            new NumberInput(this.preRollInput).w_32()
          ),
          row(
            theme,
            'Spool folder',
            'Disk buffer for long takes; empty = default',
            new Input(this.spoolDirInput).w_40()
          ),
          row(
            theme,
            'Spool threshold (MiB)',
            'Automatic takes spool above this; 0 = manual only',
            new NumberInput(this.spoolThresholdInput).w_32()
          ),
          row(
            theme,
            'Language',
            'Skip reasons and errors',
            new Select(
              'pwr-language',
              () => LANGUAGES,
              (r) => div().child(r.label),
              (id, cx) => this.setSetting('language', id, cx)
            )
              .w_32()
              .value(get('language'))
          )
        ])
      )
    ];

    return sections;
  }

  private loopbackNode(snap: RecorderSnapshot | null): AudioNode | null {
    if (!snap?.virtual_sink.enabled) {
      return null;
    }
    const expectedNode = snap.virtual_sink.playback_node_name;
    const expectedName = snap.virtual_sink.playback_name;
    return (
      listStreams().find(
        (n) =>
          n.name === expectedNode ||
          n.description === expectedName ||
          n.app.includes(expectedName)
      ) ?? null
    );
  }

  private header(snap: RecorderSnapshot | null, theme: Theme): Element {
    const isManual =
      snap?.daemon === 'running' &&
      (snap.manual_recording || snap.track?.manual === true);
    const isRecording =
      isManual ||
      (snap?.daemon === 'running' &&
        snap.recording_enabled &&
        snap.track?.status === 'recording');
    const stateLabel =
      !snap || snap.daemon === 'starting'
        ? 'Starting…'
        : snap.daemon === 'error'
          ? 'Error'
          : snap.daemon === 'stopped'
            ? 'Stopped'
            : isManual
              ? 'Manual recording'
              : !snap.recording_enabled
                ? 'Paused'
                : isRecording
                  ? 'Recording'
                  : snap.player
                    ? `Ready · ${snap.mpris_player}`
                    : snap.mpris_player
                      ? `Waiting for ${snap.mpris_player}`
                      : snap.pipewire_target
                        ? `Ready · ${snap.pipewire_target}`
                        : snap.manual_targets.length > 0
                          ? `Ready · ${snap.manual_targets.length} manual ${snap.manual_targets.length === 1 ? 'source' : 'sources'}`
                          : 'No player selected';

    const dotColor = isRecording
      ? RECORDING_DOT
      : snap?.daemon === 'running' && snap.recording_enabled
        ? ONLINE_DOT
        : snap?.daemon === 'error'
          ? WARNING_DOT
          : theme.muted_foreground;

    return h_flex()
      .flex_none()
      .items_center()
      .gap_2p5()
      .px_0p5()
      .child(
        this.page === 'settings'
          ? headerButton('pwr-back', 'icons/chevron-left.svg', 'Back')
              .ghost()
              .on_click((_e, cx) => {
                this.page = 'main';
                cx.notify();
              })
          : recordIcon(
              isRecording ? RECORDING_DOT : theme.foreground,
              isRecording,
              20
            )
      )
      .child(
        v_flex()
          .flex_1()
          .min_w_0()
          .child(
            div()
              .text_lg()
              .font_semibold()
              .truncate()
              .child(
                this.page === 'settings' ? 'Settings' : 'PipeWire Recorder'
              )
          )
          .child(
            h_flex()
              .items_center()
              .gap_1p5()
              .text_xs()
              .text_color(theme.muted_foreground)
              .child(dot(dotColor))
              .child(div().truncate().child(stateLabel))
          )
      )
      .when(this.page === 'main' && snap?.daemon === 'running', (el) =>
        el.child(
          new Switch('pwr-enabled')
            .size('small')
            .checked(snap?.recording_enabled ?? false)
            .on_change((on, cx) => this.run('setEnabled', { enabled: on }, cx))
        )
      )
      .when(this.page === 'main', (el) =>
        el.child(
          headerButton('pwr-open-settings', 'icons/settings.svg', 'Settings')
            .outline()
            .on_click((_e, cx) => this.openSettings(cx))
        )
      )
      .child(
        headerButton('pwr-restart', 'icons/refresh-cw.svg', 'Restart daemon')
          .outline()
          .loading(this.busy.has('restart'))
          .on_click((_e, cx) => this.run('restart', null, cx))
      )
      .child(
        headerButton('pwr-close', 'icons/x.svg', 'Close')
          .outline()
          .on_click(() => {
            closePanel('main');
          })
      );
  }

  private offlineCard(snap: RecorderSnapshot, theme: Theme): Element {
    return v_flex()
      .flex_none()
      .gap_2()
      .p_3()
      .rounded_xl()
      .border_1()
      .border_color(theme.border)
      .child(
        div().text_sm().font_medium().child('pipewire-recorder is not running')
      )
      .child(
        div()
          .text_xs()
          .text_color(theme.muted_foreground)
          .child(
            snap.error ??
              'Make sure `pipewire-recorder` is installed in PATH and try restarting.'
          )
      )
      .child(
        new Button('pwr-retry')
          .cursor_pointer()
          .outline()
          .size('small')
          .self_start()
          .label('Restart')
          .on_click((_e, cx) => this.run('restart', null, cx))
      );
  }

  private liveTab(
    snap: RecorderSnapshot,
    loopback: AudioNode | null,
    theme: Theme
  ): Element[] {
    return [
      section(theme, 'Current track', this.trackCard(snap, theme)),
      ...(snap.capturing && hasCapability(snap, 'level_meter')
        ? [section(theme, 'Levels', this.meter)]
        : []),
      section(
        theme,
        'Listening volume (Virtual Sink)',
        this.virtualSinkCard(snap, loopback, theme)
      )
    ];
  }

  private trackCard(snap: RecorderSnapshot, theme: Theme): Element {
    const { track } = snap;
    const isManual = snap.manual_recording || track?.manual === true;
    const quality = bitExactBadge(snap);

    if (isManual) {
      return this.manualRecordingCard(snap, quality, theme);
    }

    const supportsMultiStream = hasCapability(snap, 'multi_stream');
    const canStartManual =
      Boolean(snap.pipewire_target) ||
      (supportsMultiStream && snap.manual_targets.length > 0);
    const manualRow = this.manualStartRow(
      snap,
      supportsMultiStream,
      canStartManual,
      theme
    );

    if (!track) {
      return this.idleTrackCard(
        snap,
        quality,
        canStartManual,
        manualRow,
        theme
      );
    }

    return this.autoTrackCard(snap, track, quality, manualRow, theme);
  }

  private manualRecordingCard(
    snap: RecorderSnapshot,
    quality: BitExactBadge | null,
    theme: Theme
  ): Element {
    const manualTrack: TrackState = snap.track ?? {
      album: 'Manual Recordings',
      artist: snap.pipewire_target || 'Manual',
      bit_depth: 0,
      bit_exact: 'unverified',
      captured_ms: 0,
      channels: 0,
      duration_ms: 0,
      layout: snap.manual_layout,
      manual: true,
      reason: null,
      sample_rate: 0,
      silent_ms: 0,
      sources: [],
      status: 'recording',
      stream_silent: false,
      title: 'Manual recording',
      track_id: ''
    };
    const statusPills: Element[] = [];
    if (quality) {
      statusPills.push(qualityBadge(quality, theme));
    }
    if (manualTrack.stream_silent) {
      statusPills.push(
        silenceWarningPill(manualTrack.silent_ms, snap.language, theme)
      );
    }

    const content = v_flex()
      .gap_2()
      .child(trackHeader(manualTrack, 'Manual recording', theme));

    if (statusPills.length > 0) {
      content.child(
        h_flex().flex_wrap().items_center().gap_1p5().children(statusPills)
      );
    }

    if (manualTrack.sources.length > 0) {
      const sourcePills: Element[] = manualTrack.sources.map((src, idx) =>
        div()
          .id(`pwr-ch-src-${idx}`)
          .px_1p5()
          .py_0p5()
          .rounded_md()
          .bg(theme.muted)
          .text_xs()
          .font_family(theme.typography.mono)
          .text_color(theme.foreground)
          .child(formatChannelSource(src))
      );
      if (manualTrack.layout) {
        sourcePills.push(
          div()
            .px_1p5()
            .py_0p5()
            .rounded_md()
            .bg(theme.muted)
            .text_xs()
            .text_color(theme.muted_foreground)
            .child(formatMultiStreamLayout(manualTrack.layout))
        );
      }
      content.child(
        h_flex().flex_wrap().items_center().gap_1p5().children(sourcePills)
      );
    }

    content.child(
      h_flex()
        .items_center()
        .justify_between()
        .gap_2()
        .child(
          div()
            .text_xs()
            .font_family(theme.typography.mono)
            .text_color(theme.muted_foreground)
            .child(
              manualTrack.spool_bytes === undefined
                ? formatClock(manualTrack.captured_ms)
                : `${formatClock(manualTrack.captured_ms)} · ${formatBytes(manualTrack.spool_bytes)} raw`
            )
        )
        .child(
          h_flex()
            .items_center()
            .gap_2()
            .child(
              new Button('pwr-manual-cancel')
                .cursor_pointer()
                .ghost()
                .size('small')
                .label('Discard')
                .loading(this.busy.has('cancelManualRecording'))
                .on_click((_e, cx) =>
                  this.run('cancelManualRecording', null, cx)
                )
            )
            .child(
              new Button('pwr-manual-stop')
                .cursor_pointer()
                .danger()
                .size('small')
                .label('Stop & Save')
                .loading(this.busy.has('stopManualRecording'))
                .on_click((_e, cx) => this.run('stopManualRecording', null, cx))
            )
        )
    );

    return group(theme, [content]);
  }

  private manualStartRow(
    snap: RecorderSnapshot,
    supportsMultiStream: boolean,
    canStartManual: boolean,
    theme: Theme
  ): Element {
    const startManual = (cx: Context): void => {
      const title = supportsMultiStream
        ? this.manualTitleInput.value().trim()
        : '';
      if (title) {
        this.manualTitleInput.set_value('');
      }
      this.run('startManualRecording', title ? { title } : null, cx);
    };

    const manualStartButton = new Button('pwr-manual-start')
      .cursor_pointer()
      .outline()
      .size('small')
      .label('Record manually')
      .disabled(!canStartManual)
      .loading(this.busy.has('startManualRecording'))
      .on_click((_e, cx) => startManual(cx));

    if (!supportsMultiStream) {
      return h_flex()
        .items_center()
        .justify_end()
        .gap_2()
        .child(manualStartButton);
    }

    return v_flex()
      .gap_2()
      .when(snap.manual_targets.length > 0, (el) =>
        el.child(
          div()
            .text_xs()
            .truncate()
            .text_color(theme.muted_foreground)
            .child(
              `Manual sources (${snap.manual_targets.length}): ${snap.manual_targets.join(', ')}`
            )
        )
      )
      .child(new Input(this.manualTitleInput).w_full())
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .gap_2()
          .child(
            new Select(
              'pwr-manual-layout',
              () => MULTI_STREAM_LAYOUTS,
              (r) => div().child(r.label),
              (id, cx) => {
                if (isMultiStreamLayout(id)) {
                  this.run('setManualTargets', { layout: id }, cx);
                }
              }
            )
              .w_48()
              .value(snap.manual_layout)
          )
          .child(manualStartButton)
      );
  }

  private idleTrackCard(
    snap: RecorderSnapshot,
    quality: BitExactBadge | null,
    canStartManual: boolean,
    manualRow: Element,
    theme: Theme
  ): Element {
    const idleContent = v_flex()
      .gap_2()
      .child(
        h_flex()
          .items_center()
          .gap_2p5()
          .child(tile(theme, 'icons/music.svg'))
          .child(
            text(
              theme,
              snap.player
                ? 'No active track'
                : snap.mpris_player
                  ? `Waiting for ${snap.mpris_player}`
                  : snap.pipewire_target
                    ? `Ready · ${snap.pipewire_target}`
                    : snap.manual_targets.length > 0
                      ? `Ready · ${snap.manual_targets.length} manual ${snap.manual_targets.length === 1 ? 'source' : 'sources'}`
                      : 'No player selected',
              snap.player
                ? `Player status: ${snap.player.status}`
                : snap.mpris_player
                  ? 'Start playback to record automatically'
                  : canStartManual
                    ? 'Start a manual recording below'
                    : 'Choose a stream or device on the Streams tab'
            )
          )
      );
    if (quality) {
      idleContent.child(
        h_flex()
          .flex_wrap()
          .items_center()
          .gap_1p5()
          .child(qualityBadge(quality, theme))
      );
    }
    return group(theme, [idleContent, manualRow]);
  }

  private autoTrackCard(
    snap: RecorderSnapshot,
    track: TrackState,
    quality: BitExactBadge | null,
    manualRow: Element,
    theme: Theme
  ): Element {
    const pct =
      track.duration_ms > 0
        ? Math.max(
            0,
            Math.min(100, (track.captured_ms / track.duration_ms) * 100)
          )
        : 0;

    const trackContent = v_flex()
      .gap_2()
      .child(trackHeader(track, 'Unknown title', theme));

    const autoPills: Element[] = [];
    if (quality) {
      autoPills.push(qualityBadge(quality, theme));
    }
    if (track.status === 'recording' && track.stream_silent) {
      autoPills.push(silenceWarningPill(track.silent_ms, snap.language, theme));
    }
    if (autoPills.length > 0) {
      trackContent.child(
        h_flex().flex_wrap().items_center().gap_1p5().children(autoPills)
      );
    }

    trackContent.child(
      v_flex()
        .gap_1()
        .child(
          div()
            .h_1p5()
            .w_full()
            .rounded_full()
            .bg(theme.muted)
            .child(
              div()
                .h_full()
                .w(`${pct}%`)
                .rounded_full()
                .bg(
                  track.status === 'recording'
                    ? RECORDING_DOT
                    : theme.muted_foreground
                )
            )
        )
        .child(
          h_flex()
            .justify_between()
            .text_xs()
            .font_family(theme.typography.mono)
            .text_color(theme.muted_foreground)
            .child(formatClock(track.captured_ms))
            .child(formatClock(track.duration_ms))
        )
    );

    const rows: Element[] = [trackContent];

    if (track.reason) {
      rows.push(
        div().text_xs().text_color(theme.muted_foreground).child(track.reason)
      );
    }

    rows.push(manualRow);

    return group(theme, rows);
  }

  private virtualSinkCard(
    snap: RecorderSnapshot,
    loopback: AudioNode | null,
    theme: Theme
  ): Element {
    const rows: Element[] = [
      h_flex()
        .items_center()
        .gap_2()
        .child(
          text(
            theme,
            'Virtual capture sink',
            snap.virtual_sink.enabled
              ? snap.virtual_sink.routed
                ? `Active · ${snap.mpris_player || snap.pipewire_target || 'player'} routed at 100%`
                : 'Active · waiting for player stream'
              : 'Decouple listening volume from 100% capture'
          )
        )
        .child(
          new Switch('pwr-virtual-sink')
            .size('small')
            .checked(snap.virtual_sink.enabled)
            .on_change((on, cx) =>
              this.run('setVirtualSink', { enabled: on }, cx)
            )
        )
    ];

    if (snap.virtual_sink.enabled) {
      if (loopback) {
        const pct = linearToPercent(loopback.volume);
        rows.push(
          h_flex()
            .items_center()
            .gap_1()
            .child(
              (loopback.mute
                ? iconButton(
                    'pwr-lb-mute',
                    'icons/volume-x.svg',
                    'Unmute'
                  ).danger()
                : iconButton(
                    'pwr-lb-mute',
                    'icons/volume-2.svg',
                    'Mute'
                  ).ghost()
              ).on_click(() => {
                try {
                  setMute(loopback.id, !loopback.mute);
                } catch (error) {
                  console.warn(`pipewire-recorder: setMute: ${String(error)}`);
                }
              })
            )
            .child(slider(this.volume, theme, false))
            .child(
              div()
                .w_10()
                .flex_none()
                .text_right()
                .text_xs()
                .font_family(theme.typography.mono)
                .text_color(theme.muted_foreground)
                .child(loopback.mute ? 'MUTE' : `${pct}%`)
            )
        );
      } else {
        rows.push(
          div()
            .text_xs()
            .text_color(theme.muted_foreground)
            .child(
              `Waiting for loopback mixer "${snap.virtual_sink.playback_name}"…`
            )
        );
      }
    }

    return group(theme, rows);
  }

  private recentTab(snap: RecorderSnapshot, theme: Theme): Element[] {
    const entries = recentTracks();
    const canSplit = hasCapability(snap, 'split_recording');
    const splitPath = splitting();
    const headerRow = h_flex()
      .items_center()
      .justify_between()
      .px_0p5()
      .child(
        div()
          .text_xs()
          .text_color(theme.muted_foreground)
          .child(`${snap.index_count} tracks in index`)
      )
      .child(
        new Button('pwr-verify')
          .cursor_pointer()
          .outline()
          .size('small')
          .label('Verify index')
          .loading(this.busy.has('verifyIndex'))
          .on_click((_e, cx) => this.run('verifyIndex', null, cx))
      );

    if (entries.length === 0) {
      return [
        headerRow,
        group(theme, [
          div()
            .text_xs()
            .text_color(theme.muted_foreground)
            .child('No recorded tracks yet.')
        ])
      ];
    }

    return [
      headerRow,
      group(
        theme,
        entries.map((entry, idx) =>
          h_flex()
            .id(`pwr-recent-${idx}`)
            .items_center()
            .gap_2()
            .child(
              text(
                theme,
                entry.title,
                entry.album ? `${entry.artist} · ${entry.album}` : entry.artist
              )
            )
            .child(
              div()
                .flex_none()
                .text_xs()
                .font_family(theme.typography.mono)
                .text_color(theme.muted_foreground)
                .child(formatClock(entry.duration_ms))
            )
            .when(canSplit && (entry.sources?.length ?? 0) > 1, (el) =>
              el.children(
                [false, true].map((mixdown) =>
                  new Button(`pwr-${mixdown ? 'mix' : 'split'}-${idx}`)
                    .cursor_pointer()
                    .ghost()
                    .size('small')
                    .label(mixdown ? 'Mixdown' : 'Split')
                    .tooltip(mixdown ? 'Create stereo mixdown' : 'Split tracks')
                    .disabled(splitPath !== null)
                    .loading(splitPath === entry.file_path)
                    .on_click((_e, cx) =>
                      this.run(
                        'splitRecording',
                        { filePath: entry.file_path, mixdown },
                        cx
                      )
                    )
                )
              )
            )
            .child(
              iconButton(`pwr-copy-${idx}`, 'icons/copy.svg', 'Copy file path')
                .ghost()
                .on_click((_e, cx) => {
                  cx.write_to_clipboard(entry.file_path);
                })
            )
        )
      )
    ];
  }

  private streamsTab(snap: RecorderSnapshot, theme: Theme): Element[] {
    const info = streams();
    const players = info?.mpris_players ?? [];
    const nodes = info?.pipewire_nodes ?? [];
    const supportsMultiStream = hasCapability(snap, 'multi_stream');

    const parts: Element[] = [
      h_flex()
        .items_center()
        .justify_between()
        .gap_2()
        .px_0p5()
        .child(
          div()
            .flex_1()
            .min_w_0()
            .text_xs()
            .truncate()
            .text_color(theme.muted_foreground)
            .child(
              supportsMultiStream
                ? 'Click to set target · Check boxes for manual multi-stream'
                : 'Click a player to switch target'
            )
        )
        .child(
          new Button('pwr-streams-refresh')
            .cursor_pointer()
            .outline()
            .size('small')
            .label('Refresh')
            .loading(this.busy.has('refreshStreams'))
            .on_click((_e, cx) => this.run('refreshStreams', null, cx))
        )
    ];

    if (supportsMultiStream && snap.manual_targets.length > 0) {
      parts.push(
        group(theme, [
          h_flex()
            .items_center()
            .gap_2()
            .child(
              text(
                theme,
                `Manual capture sources (${snap.manual_targets.length})`,
                snap.manual_targets.join(', ')
              )
            )
            .child(
              new Button('pwr-manual-targets-clear')
                .cursor_pointer()
                .ghost()
                .size('small')
                .label('Clear')
                .loading(this.busy.has('setManualTargets'))
                .on_click((_e, cx) =>
                  this.run('setManualTargets', { targets: [] }, cx)
                )
            )
        ])
      );
    }

    parts.push(
      section(
        theme,
        'MPRIS Players',
        players.length === 0
          ? group(theme, [
              div()
                .text_xs()
                .text_color(theme.muted_foreground)
                .child('No active MPRIS players detected.')
            ])
          : group(
              theme,
              players.map((p, idx) => {
                const currentPlayer = snap.mpris_player.toLowerCase();
                const selected =
                  currentPlayer.length > 0 &&
                  (p.short_name.toLowerCase() === currentPlayer ||
                    p.short_name.toLowerCase().startsWith(`${currentPlayer}.`));
                return h_flex()
                  .id(`pwr-mpris-${idx}`)
                  .items_center()
                  .gap_2()
                  .cursor_pointer()
                  .on_click((_e, cx) => {
                    const base = p.short_name.split('.')[0] || p.short_name;
                    this.run(
                      'setTarget',
                      { mprisPlayer: base, pipewireTarget: base },
                      cx
                    );
                  })
                  .child(
                    text(
                      theme,
                      p.short_name,
                      p.track ? `${p.status} · ${p.track}` : p.status
                    )
                  )
                  .when(selected, (el) =>
                    el.child(new Icon('icons/check.svg').size('small'))
                  );
              })
            )
      )
    );

    const appStreams = nodes.filter(
      (n) => !n.media_class || n.media_class === 'Stream/Output/Audio'
    );
    const outputSinks = nodes.filter((n) => n.media_class === 'Audio/Sink');
    const inputSources = nodes.filter((n) =>
      n.media_class?.startsWith('Audio/Source')
    );

    const renderNodeList = (
      sectionTitle: string,
      emptyLabel: string,
      idPrefix: string,
      list: NodeState[],
      isDevice: boolean
    ): Element =>
      section(
        theme,
        sectionTitle,
        list.length === 0
          ? group(theme, [
              div()
                .text_xs()
                .text_color(theme.muted_foreground)
                .child(emptyLabel)
            ])
          : group(
              theme,
              list.map((n, idx) => {
                const label = n.app_name || n.node_name || `#${n.serial}`;
                const vol = n.mute
                  ? 'MUTED'
                  : n.volume === null
                    ? '100%'
                    : `${linearToPercent(n.volume)}%`;
                const selected = matchesPipeWireTarget(snap.pipewire_target, n);
                const formatLine = formatNodeFormat(n);
                const inManual =
                  supportsMultiStream &&
                  snap.manual_targets.some((t) => matchesPipeWireTarget(t, n));
                const selectNode = (_e: unknown, cx: Context): void => {
                  if (isDevice) {
                    this.run(
                      'setTarget',
                      {
                        mprisPlayer: '',
                        pipewireTarget: n.node_name || String(n.serial)
                      },
                      cx
                    );
                  } else {
                    const target =
                      n.app_name ||
                      n.node_name ||
                      n.binary_name ||
                      String(n.serial);
                    const keepMpris = mprisMatchesNode(snap.mpris_player, n)
                      ? snap.mpris_player
                      : '';
                    this.run(
                      'setTarget',
                      {
                        mprisPlayer: keepMpris,
                        pipewireTarget: target
                      },
                      cx
                    );
                  }
                };

                const details = v_flex()
                  .id(`${idPrefix}-pick-${idx}`)
                  .flex_1()
                  .min_w_0()
                  .cursor_pointer()
                  .on_click(selectNode)
                  .child(div().text_sm().font_medium().truncate().child(label))
                  .child(
                    div()
                      .text_xs()
                      .truncate()
                      .text_color(theme.muted_foreground)
                      .child(
                        `serial ${n.serial} · ${n.binary_name || n.node_name}`
                      )
                  )
                  .when(formatLine !== null, (el) =>
                    el.child(
                      div()
                        .text_xs()
                        .font_family(theme.typography.mono)
                        .truncate()
                        .text_color(theme.muted_foreground)
                        .child(formatLine ?? '')
                    )
                  );

                return h_flex()
                  .id(`${idPrefix}-${idx}`)
                  .items_center()
                  .gap_2()
                  .when(supportsMultiStream, (el) =>
                    el.child(
                      new Checkbox(`${idPrefix}-manual-${idx}`)
                        .size('small')
                        .checked(inManual)
                        .tooltip('Include in manual multi-stream capture')
                        .on_change((checked, cx) => {
                          this.run(
                            'toggleManualTarget',
                            {
                              app_name: n.app_name,
                              binary_name: n.binary_name,
                              enabled: checked,
                              id: n.id,
                              isDevice,
                              node_name: n.node_name,
                              serial: n.serial
                            },
                            cx
                          );
                        })
                    )
                  )
                  .child(details)
                  .child(
                    div()
                      .flex_none()
                      .text_xs()
                      .font_family(theme.typography.mono)
                      .text_color(
                        isDevice || n.is_unity
                          ? theme.muted_foreground
                          : theme.destructive
                      )
                      .child(vol)
                  )
                  .when(selected, (el) =>
                    el.child(new Icon('icons/check.svg').size('small'))
                  );
              })
            )
      );

    parts.push(
      renderNodeList(
        'PipeWire Audio Streams',
        'No active PipeWire output streams.',
        'pwr-node',
        appStreams,
        false
      )
    );
    parts.push(
      renderNodeList(
        'Output Devices (Sinks)',
        'No PipeWire output devices detected.',
        'pwr-sink',
        outputSinks,
        true
      )
    );
    parts.push(
      renderNodeList(
        'Input Devices (Microphones)',
        'No PipeWire input devices detected.',
        'pwr-source',
        inputSources,
        true
      )
    );

    return parts;
  }

  private run(method: string, args: Value, cx: Context): void {
    this.busy.add(method);
    cx.notify();
    void cx.spawn(async (cx) => {
      try {
        await call(method, args);
      } catch (error) {
        console.warn(`pipewire-recorder: ${method}: ${String(error)}`);
      } finally {
        this.busy.delete(method);
        cx.notify();
      }
    });
  }
}

/** Live VU bars; its own view so ~12 frames/s render only the meter, not the panel. */
class LevelMeter extends View {
  public render(cx: Context): Element {
    const theme = cx.theme();
    const levels = audioLevels();
    if (!levels) {
      return group(theme, [
        div()
          .text_xs()
          .text_color(theme.muted_foreground)
          .child('Waiting for audio…')
      ]);
    }
    const rows: [string, Level, boolean][] =
      levels.sources.length > 0
        ? levels.sources.map((src) => [src.name, src, src.silent])
        : levels.channels.map((ch) => [
            levels.channels.length === 2
              ? ch.index === 0
                ? 'L'
                : 'R'
              : `Ch ${ch.index + 1}`,
            ch,
            false
          ]);
    return group(theme, [
      v_flex()
        .gap_1p5()
        .when(levels.clipping, (el) =>
          el.child(
            div()
              .self_start()
              .px_1p5()
              .py_0p5()
              .rounded_md()
              .bg(tintedBg(RECORDING_DOT, 0.18))
              .text_xs()
              .font_semibold()
              .text_color(RECORDING_DOT)
              .child('CLIPPING')
          )
        )
        .children(
          rows.map(([label, level, silent]) =>
            levelRow(label, level, silent, theme)
          )
        )
    ]);
  }
}

const toPct = (dbfs: number): number =>
  Math.max(0, Math.min(100, ((dbfs + 60) / 60) * 100));

const bandColor = (dbfs: number): Color => {
  const band = levelBand(dbfs);
  return band === 'ok'
    ? ONLINE_DOT
    : band === 'warn'
      ? WARNING_DOT
      : RECORDING_DOT;
};

/** Bar spans -60..0 dBFS of the peak level, with a tick at the peak-hold level. */
function levelRow(
  label: string,
  level: Level,
  silent: boolean,
  theme: Theme
): Element {
  const hold = level.peak_hold_dbfs;
  return h_flex()
    .items_center()
    .gap_2()
    .child(
      div()
        .w_20()
        .flex_none()
        .text_xs()
        .truncate()
        .when(silent, (el) => el.text_color(theme.muted_foreground))
        .child(label)
    )
    .child(
      div()
        .relative()
        .flex_1()
        .h_1p5()
        .rounded_full()
        .bg(theme.muted)
        .child(
          div()
            .h_full()
            .w(`${toPct(level.peak_dbfs)}%`)
            .rounded_full()
            .bg(bandColor(level.peak_dbfs))
        )
        .when(hold !== undefined && hold > -60, (el) =>
          el.child(
            div()
              .absolute()
              .top_0()
              .h_full()
              .w_0p5()
              .left(`${toPct(hold)}%`)
              .bg(bandColor(hold))
          )
        )
    )
    .child(
      div()
        .w_12()
        .flex_none()
        .text_right()
        .text_xs()
        .font_family(theme.typography.mono)
        .text_color(theme.muted_foreground)
        .child(
          silent
            ? 'silent'
            : level.peak_dbfs <= LEVEL_FLOOR_DBFS
              ? '-inf'
              : level.peak_dbfs.toFixed(1)
        )
    );
}

function mprisMatchesNode(mprisPlayer: string, node: NodeState): boolean {
  const player = mprisPlayer.trim().toLowerCase();
  if (!player) {
    return false;
  }
  return [node.app_name, node.binary_name, node.node_name].some((field) => {
    const f = field.trim().toLowerCase();
    return (
      f.length > 0 && (f === player || f.includes(player) || player.includes(f))
    );
  });
}

function qualityBadge(badge: BitExactBadge, theme: Theme): Element {
  const color =
    badge.tone === 'ok'
      ? ONLINE_DOT
      : badge.tone === 'warn'
        ? WARNING_DOT
        : badge.tone === 'error'
          ? RECORDING_DOT
          : theme.muted_foreground;
  const bg = badge.tone === 'muted' ? theme.muted : tintedBg(color, 0.16);
  return div()
    .id('pwr-bit-exact-badge')
    .flex_none()
    .px_1p5()
    .py_0p5()
    .rounded_md()
    .bg(bg)
    .text_xs()
    .font_medium()
    .text_color(color)
    .tooltip(badge.tooltip)
    .child(badge.label);
}

function silenceWarningPill(
  silentMs: number,
  language: string,
  theme: Theme
): Element {
  const isGerman = language.toLowerCase().startsWith('de');
  return div()
    .id('pwr-silence-warning')
    .flex_none()
    .px_1p5()
    .py_0p5()
    .rounded_md()
    .bg(tintedBg(WARNING_DOT, 0.18))
    .text_xs()
    .font_medium()
    .text_color(WARNING_DOT)
    .tooltip(
      isGerman
        ? 'Kein hörbares Audiosignal auf der gewählten Quelle erkannt.'
        : 'No audible signal detected on the selected capture source.'
    )
    .child(
      h_flex()
        .items_center()
        .gap_1()
        .child(dot(WARNING_DOT))
        .child(
          div()
            .text_color(WARNING_DOT)
            .font_family(theme.typography.sans)
            .child(formatSilenceWarning(silentMs, language))
        )
    );
}

function trackHeader(
  track: TrackState,
  fallbackTitle: string,
  theme: Theme
): Element {
  return h_flex()
    .items_center()
    .gap_2p5()
    .child(tile(theme, 'icons/disc-3.svg'))
    .child(
      text(
        theme,
        track.title || fallbackTitle,
        track.album ? `${track.artist} · ${track.album}` : track.artist
      )
    )
    .child(trackBadge(track, theme));
}

function trackBadge(track: TrackState, theme: Theme): Element {
  if (track.manual || track.status === 'recording') {
    return div()
      .flex_none()
      .px_1p5()
      .py_0p5()
      .rounded_md()
      .bg(tintedBg(RECORDING_DOT, 0.18))
      .text_xs()
      .font_semibold()
      .text_color(RECORDING_DOT)
      .child(track.manual ? 'MANUAL' : 'REC');
  }
  if (track.status === 'invalidated') {
    return div()
      .flex_none()
      .px_1p5()
      .py_0p5()
      .rounded_md()
      .bg(tintedBg(WARNING_DOT, 0.18))
      .text_xs()
      .font_semibold()
      .text_color(WARNING_DOT)
      .child('DISCARDED');
  }
  const label = track.status === 'skipped' ? 'SKIPPED' : 'PAUSED';
  return div()
    .flex_none()
    .px_1p5()
    .py_0p5()
    .rounded_md()
    .bg(theme.muted)
    .text_xs()
    .font_semibold()
    .text_color(theme.muted_foreground)
    .child(label);
}

function row(
  theme: Theme,
  title: string,
  desc: string,
  control: Element
): Element {
  return h_flex()
    .items_center()
    .gap_2()
    .child(text(theme, title, desc))
    .child(div().flex_none().child(control));
}

function numberState(
  min: number,
  max: number,
  step: number,
  value: number
): InputState {
  const state = InputState(undefined, String(value));
  state.set_min(min);
  state.set_max(max);
  state.set_step(step);
  return state;
}

function section(
  theme: Theme,
  title: string,
  content: Element | Entity
): Element {
  return v_flex()
    .flex_none()
    .gap_1p5()
    .child(
      div()
        .px_0p5()
        .text_xs()
        .font_medium()
        .text_color(theme.muted_foreground)
        .child(title)
    )
    .child(content);
}

function group(theme: Theme, rows: Element[]): Element {
  return v_flex()
    .flex_none()
    .rounded_xl()
    .bg(theme.accent)
    .border_1()
    .border_color(theme.border)
    .overflow_hidden()
    .children(
      rows.map((row, i) => {
        const cell = div().px_3().py_2p5().child(row);
        return i ? cell.border_t_1().border_color(theme.border) : cell;
      })
    );
}

function scroll(id: string): Element<'div'> {
  return v_flex().id(id).flex_1().min_h_0().overflow_y_scroll().gap_3();
}

function empty(theme: Theme, textLine: string): Element {
  return v_flex()
    .flex_1()
    .items_center()
    .justify_center()
    .gap_2()
    .text_sm()
    .text_color(theme.muted_foreground)
    .child(recordIcon(theme.muted_foreground, false, 24))
    .child(textLine);
}

function tile(theme: Theme, icon: string): Element {
  return div()
    .flex_none()
    .size_8()
    .flex()
    .items_center()
    .justify_center()
    .rounded_lg()
    .bg(theme.muted)
    .child(new Icon(icon).size('small'));
}

function text(theme: Theme, title: string, desc: string): Element {
  return v_flex()
    .flex_1()
    .min_w_0()
    .child(div().text_sm().font_medium().truncate().child(title))
    .child(
      div().text_xs().truncate().text_color(theme.muted_foreground).child(desc)
    );
}

function slider(state: SliderState, theme: Theme, disabled: boolean): Element {
  return Slider.new(state)
    .flex_1()
    .px_2()
    .opacity(disabled ? 0.5 : 1)
    .child(
      SliderTrack.new(state)
        .flex()
        .items_center()
        .h_6()
        .w_full()
        .when(!disabled, (el) => el.cursor_pointer())
        .child(
          SliderIndicator.new(state)
            .relative()
            .w_full()
            .h_1p5()
            .rounded_full()
            .bg(tintedBg(theme.primary, 0.2))
            .range_style((fill) => fill.rounded_full().bg(theme.primary))
            .child(
              SliderThumb.new(state)
                .size_4()
                .ml(-8)
                .top(-5)
                .p(1)
                .rounded_full()
                .bg(tintedBg(theme.primary, 0.5))
                .child(
                  div().size_full().rounded_full().bg(theme.primary_foreground)
                )
            )
        )
    );
}

function headerButton(
  id: string,
  icon: string,
  label: string
): Element<'Button'> {
  return new Button(id)
    .cursor_pointer()
    .size_8()
    .p_0()
    .tooltip(label)
    .child(new Icon(icon).size('small'));
}

function iconButton(
  id: string,
  icon: string,
  label: string
): Element<'Button'> {
  return new Button(id)
    .cursor_pointer()
    .size('small')
    .size_7()
    .p_0()
    .tooltip(label)
    .child(new Icon(icon).size('small'));
}

function single(value: SliderValue): number {
  return Array.isArray(value) ? value[1] : value;
}
