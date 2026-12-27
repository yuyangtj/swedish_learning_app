# Swedish Course Production Pipeline

This directory contains a Node.js pipeline for generating Swedish lesson videos with Gemini (and other LLMs), uploading them to YouTube, and publishing the course catalog to the app.

## Prerequisites

- Node.js 18+
- ffmpeg installed and available on `$PATH`
- A Gemini API key ([get one](https://aistudio.google.com/app/apikey))
- A Google Cloud project with YouTube Data API v3 enabled (for uploads)
- A Firebase service account key (for publishing to Firestore)

## Setup

1. Copy the example environment file and fill in your keys:

   ```bash
   cp pipeline/.env.example pipeline/.env
   ```

2. Authorize YouTube upload:

   ```bash
   npm run pipeline -- youtube-auth
   ```

   Save the printed refresh token into `pipeline/.env`.

## Usage

Generate a full course from a config file:

```bash
npm run pipeline -- generate --config pipeline/config/swedish-basics.json
```

Steps can also be run individually:

```bash
# 1. Plan lesson scripts
npm run pipeline -- plan --config pipeline/config/swedish-basics.json

# 2. Generate audio and visuals
npm run pipeline -- assets --config pipeline/config/swedish-basics.json

# 3. Render videos with ffmpeg
npm run pipeline -- render --config pipeline/config/swedish-basics.json

# 4. Upload to YouTube
npm run pipeline -- upload --config pipeline/config/swedish-basics.json

# 5. Publish course manifest to Firestore / JSON
npm run pipeline -- publish --config pipeline/config/swedish-basics.json
```

Use `--dry-run` to generate assets locally without uploading or publishing.

## Output

All generated files are written to `output/`:

```
output/
└── {courseId}/
    ├── course.json
    ├── manifest.json
    ├── lessons/
    │   ├── 01-greetings/
    │   │   ├── script.json
    │   │   ├── audio.mp3
    │   │   ├── slide-001.png
    │   │   └── video.mp4
    │   └── ...
    └── thumbs/
```
