# Cutline

Desktop video editor built with Tauri v2, React 19, TypeScript, Tailwind CSS v4, and Rust.

## Prerequisites

- [Node.js](https://nodejs.org/) (v20+ recommended)
- [Rust](https://www.rust-lang.org/tools/install) (stable toolchain)
- Tauri v2 system dependencies (see [Tauri Prerequisites](https://v2.tauri.app/start/prerequisites/))
- `ffmpeg` / `ffprobe` available on `PATH` (and placed in `src-tauri/bin/ffmpeg.exe` and `src-tauri/bin/ffprobe.exe` for Tauri bundling)

## Development

```bash
npm install
npm run tauri dev
```

## Scripts

- `npm run dev` — Start the Vite frontend dev server
- `npm run build` — Typecheck and build the frontend bundle (`dist/`)
- `npm run typecheck` — Run `tsc --noEmit`
- `npm run lint` — Run `oxlint`
- `npm run tauri build` — Build the Tauri desktop application

## Backend Tests

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```
