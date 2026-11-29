# PipeWire Recorder

Corona plugin for [`pipewire-recorder`](https://github.com/jojowaldi/pipewire-recorder) — automatic PipeWire audio stream recording (FLAC, WAV, MP3, Opus, Ogg, M4A) with MPRIS2 metadata, cover art embedding, optional online enrichment, completeness validation, and deduplication.

## How it works

- Enabling the plugin on Corona's **Plugins** page starts `pipewire-recorder run --ipc` in the background.
- Disabling the plugin terminates the process group cleanly (releasing `pw-record`, `pw-loopback`, and any PipeWire `target.object` routing).
- **Bar widget** (`pipewire-recorder:recorder`): red when actively recording, neutral when ready, dimmed when paused or offline. Left-click opens the panel; right-click pauses/resumes recording.
- **Panel** (`pipewire-recorder:main`): shows the live track, capture progress, skip/discard reason, native `corona/pipewire` listening volume slider when the virtual capture sink is enabled, recent recordings, and detected MPRIS/PipeWire streams.
- **Settings page** (gear button in the panel header): auto-start, notifications, output folder, output format and bitrate, MPRIS player / PipeWire target, virtual capture sink, 100% volume enforcement, online metadata enrichment (date, genre, ISRC, lyrics, cover art) with MusicBrainz, LRCLIB and Deezer/iTunes fallback each toggleable, track end grace, and language (English/German skip reasons and errors). The same settings are in Corona's settings app; changes apply live to the running recorder.
- **Enrich recorded tracks** (settings page): runs `pipewire-recorder enrich` over the saved FLAC files to fill in tags, genre, lyrics, covers and ReplayGain; **Recheck** adds `--recheck` to re-query already checked tracks for missing fields, and **Overwrite** adds `--force`.

## Requirements

- `pipewire-recorder` installed on `PATH` (with `run --ipc` support).
- PipeWire + WirePlumber + `flac`/`metaflac`/`curl`, plus `ffmpeg` for lossy formats (bundled automatically when built via the Nix flake).
