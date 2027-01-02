# Portal kit

Covers and preview films for the portals, photographed and filmed in the real game. Needs `ffmpeg` and a GPU.

```sh
npm run build
npm run portal-kit
```

It takes about a minute and a half. Add a folder and part of a file name to make only some of them, as in `npm run portal-kit -- /tmp/kit cover`.

| File | Size | For |
| --- | --- | --- |
| `cover-16x9.png` | 1920 × 1080 | itch.io, MSN |
| `cover-1x1.png` | 1080 × 1080 | Poki, which takes no title |
| `cover-3x4.png` | 900 × 1200 | Tall tiles |
| `hover-preview.mp4` | 1280 × 720, 10 s | Hover previews |
| `crazygames/cover-16x9.png` | 1920 × 1080 | CrazyGames landscape, with the title |
| `crazygames/cover-1x1.png` | 800 × 800 | CrazyGames square, with the title |
| `crazygames/cover-2x3.png` | 800 × 1200 | CrazyGames portrait, with the title |
| `crazygames/preview-16x9.mp4` | 1920 × 1080, 16 s | CrazyGames landscape film |
| `crazygames/preview-2x3.mp4` | 1080 × 1620, 16 s | CrazyGames portrait film |

Every cover is the same near miss with a truck in The Loop, framed for its shape. The films drive four cars through The Loop, up the Kennedy, along the lake and into O'Hare, and cut to the seconds with the most close passes. A film starts and ends on a cut, so it loops without a seam. None has sound or any of the HUD.

The pictures stay out of git. CrazyGames lists its sizes in its [cover guide](https://docs.crazygames.com/requirements/game-covers/).
