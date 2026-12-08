# AI Video Editor — Part 2: Core Video Engine

A fresh, scene-driven Remotion engine. AI modules will eventually generate a validated Scene Plan; this engine turns that plan into a video.

## Requirements
- Node.js 20 or newer
- npm
- FFmpeg installed and available as `ffmpeg` in PATH (needed for post-processing)

## Install
```bash
npm install
```

## Preview
```bash
npm run dev
```

## Render a 1080p MP4
```bash
npm run render
```
Output: `out/video.mp4`

## Optional FFmpeg post-processing
```bash
npm run postprocess
```
Output: `out/video-final.mp4`

## Validate TypeScript
```bash
npm run typecheck
```

## Current scope
- 1920×1080, 30 FPS composition
- Sequential scenes with explicit durations
- Video, image, text, caption, and audio layers
- Scene fade-in/fade-out
- Zod validation for the scene plan
- H.264 MP4 render via Remotion
- Optional FFmpeg normalization/transcode stage

## Important
This is the core rendering foundation, not the finished professional editor. Cloud workers, database-backed projects, asset discovery, AI director, advanced masks/keyframes, and production-grade audio mixing are later roadmap parts. Rendering happens wherever the worker runs; do not run renders on the user's local machine when deploying the cloud workflow.
