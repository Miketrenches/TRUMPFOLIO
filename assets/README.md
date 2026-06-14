# Trumpfolio · Assets

## Background hero video

The cinematic page is built around a looping background clip. Drop your Trump
edit here so the site picks it up automatically:

| File                | Required? | Format                  | Notes                                |
| ------------------- | --------- | ----------------------- | ------------------------------------ |
| `hero.mp4`          | yes       | H.264 (MP4)             | Primary source — every browser plays |
| `hero.webm`         | optional  | VP9 or AV1 (WebM)       | Better compression for Chrome/Firefox |

If neither file is present the page falls back to a moody dark gradient so
nothing breaks while you are still cutting the edit.

### Encoding recommendations

Aim for a file that loads fast on a phone *and* looks cinematic on a laptop:

- **Resolution**: 1920 × 1080 (1080p). 2K is overkill for a background.
- **Frame rate**: 24fps (cinematic) or 30fps. Avoid 60fps — too big.
- **Codec**: H.264 main profile, level 4.0 (mp4) · VP9 (webm).
- **Bitrate**: target 1.5–3.5 Mbps. CRF 24–28 with a 2-pass encode is great.
- **Audio**: **strip it.** The video plays muted; audio just bloats the file.
- **Length**: 8–18 seconds is the sweet spot for a loop.
- **File size**: aim for **under 8 MB**. Hard cap at 15 MB.
- **Loop point**: cut the first and last frames so they match — the loop is
  invisible to the viewer that way.

### One-liner encode (ffmpeg)

```bash
# MP4 (universal)
ffmpeg -i source.mov -an -c:v libx264 -preset slow -crf 26 \
  -pix_fmt yuv420p -movflags +faststart -vf "scale=1920:-2" hero.mp4

# WebM (better compression — optional)
ffmpeg -i source.mov -an -c:v libvpx-vp9 -crf 32 -b:v 0 \
  -row-mt 1 -vf "scale=1920:-2" hero.webm
```

### Color & mood tips

The site applies a slight desaturation + dim filter on top of the video, plus a
radial scrim, so text stays legible. Edit-time tips:

- Lean dark. Bright highlights bleed through the scrim and fight the text.
- Avoid pure white — slight cream tones tie in with the gold accents.
- Mid-tone reds and navys play nicely with the existing palette.
- Slow movement reads more "prestige" than fast cuts.

## Other assets

- `coin.png` — the brand mark in the top-left (also used as the favicon and as
  the video poster while it buffers).
- `banner.png` — reference banner kept around for design iterations.
