# PipeWire Recorder

Corona plugin for [`pipewire-recorder`](https://github.com/jojowaldi/pipewire-recorder) — automatic PipeWire audio stream recording (FLAC, WAV, MP3, Opus, Ogg, M4A) with MPRIS2 metadata, cover art embedding, optional online enrichment, completeness validation, and deduplication.

## How it works

- Enabling the plugin on Corona's **Plugins** page starts `pipewire-recorder run --ipc` in the background.
- Disabling the plugin terminates the process group cleanly (releasing `pw-record`, `pw-loopback`, and any PipeWire `target.object` routing).
- **Bar widget** (`pipewire-recorder:recorder`): red when actively recording, neutral when ready, dimmed when paused or offline. Left-click opens the panel; right-click pauses/resumes recording; middle-click toggles manual recording (using saved multi-stream sources when configured).
- **Panel** (`pipewire-recorder:main`): shows the live track, bit-exact quality badge, capture progress, skip/discard reason, non-blocking silent-stream warnings and multi-stream layout/title/channel badges and the captured raw size (`42:18 · 1.4 GiB raw`, daemons with `disk_spool`) for manual recordings, live VU meters per source (multi-stream, silent sources dimmed and marked `silent`) or per channel with a peak-hold tick and a clipping badge while capturing (daemons with `level_meter`; the meter only runs while the panel is open), native `corona/pipewire` listening volume slider when the virtual capture sink is enabled, recent recordings with **Split** (one file per source) and **Mixdown** (stereo mix) actions for multi-source recordings (daemons with `split_recording`; the status line lists the created files), and detected MPRIS/PipeWire streams with native format metadata and multi-source selection.
- **Settings page** (gear button in the panel header): auto-start, notifications, output folder, output format and bitrate, MPRIS player / PipeWire target, virtual capture sink, 100% volume enforcement, strict bit-exact mode and silent stream detection (when supported by the daemon), online metadata enrichment (date, genre, ISRC, lyrics, cover art) with MusicBrainz, LRCLIB and Deezer/iTunes fallback each toggleable, track end grace, pre-roll for late-announced tracks, disk spool folder and threshold (live via `set_spool` on daemons with `disk_spool`; errors such as a manual take stopped because the disk is full show in the status line), and language (English/German skip reasons and errors). The same manifest settings are in Corona's settings app; changes apply live to the running recorder.
- **Enrich recorded tracks** (settings page): runs `pipewire-recorder enrich` over the saved FLAC files to fill in tags, genre, lyrics, covers and ReplayGain; **Recheck** adds `--recheck` to re-query already checked tracks for missing fields, and **Overwrite** adds `--force`.

## Requirements

- `pipewire-recorder` installed on `PATH` (with `run --ipc` support).
- PipeWire + WirePlumber + `flac`/`metaflac`/`curl`, plus `ffmpeg` for lossy formats (bundled automatically when built via the Nix flake).
