# RTBRT's Unli Rice

A free, local AI video studio web app wired for **Wan2.2 TI2V 5B** (GGUF) using `stable-diffusion.cpp` (`sd-cli`). “Unli Rice” is a tongue-in-cheek brand name — this is a general video generator, not a food app.

## Can you use this model for free? YES.

- **Model:** Wan2.2 TI2V 5B (`Wan2.2-TI2V-5B-Q4_K_M.gguf`)
- **License:** Apache 2.0 (free for personal and commercial use)
- **Source:** https://github.com/Wan-Video/Wan2.2 (LICENSE: Apache 2.0)
- **Cost to run locally:** $0 per video, no subscription, no API credits. Your prompts/media stay on your machine.

The Wan2.2 README states: "The models in this repository are licensed under the Apache 2.0 License... granting you the freedom to use them..." (you are responsible for lawful use).

## What this website includes

- **Text to Video** mode
- **Reference Photo** (image-to-video) mode
- **Reference Video** mode (extracts a guide frame for conditioning)
- **AI Assistant** (video generator assistant) to turn ideas into prompts (runs locally, no API key)
- **Live progress bar** with short, motivating quotes while a video renders
- **Orientation:** Landscape / Portrait / Square
- **Quality presets:** `470` (low-VRAM fast preview: 384×224), `720` (HD, native), `1080` (max/native-upscale label)
- Local backend (`server.mjs`) that runs `sd-cli` for real generation
- **Recent generations** history (served from the backend)

## Your detected setup (this machine)

- Model found: `C:\Users\Trabtor\Apps\Amuse\Models\Diffusion\Wan2.2-TI2V-5B-Q4_K_M.gguf` (3.2 GB)
- sd-cli found: `C:\Users\Trabtor\Apps\Amuse\RuntimeStableDiffusionCpp\vulkan\sd-cli.exe`
- VAE + text encoder: downloaded into this app's `models` folder (free):
  - `models\wan2.2_vae.safetensors` — [Comfy-Org/Wan_2.2_ComfyUI_Repackaged](https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged)
  - `models\umt5-xxl-encoder-Q4_K_M.gguf` — [city96/umt5-xxl-encoder-gguf](https://huggingface.co/city96/umt5-xxl-encoder-gguf)
  - Paths are pre-filled in the UI and used as backend defaults.

## How to run

1. Double-click **START.bat** (recommended). It resumes any incomplete VAE/text-encoder download automatically, then starts the server.
   - Or run manually:
     ```powershell
     cd "C:\Users\Trabtor\Documents\Default Project\rtbrts-unli-rice"
     node server.mjs
     ```
2. Open http://localhost:8787
3. The VAE + text encoder paths are pre-filled. Just pick a prompt and press **Generate Video (Free)**.
4. Keep the default **470** preset for a fast, low-VRAM real render. Higher presets need substantially more GPU/RAM.
5. Watch the progress bar and rotating quotes while the model renders. Only one generation runs at a time so the laptop GPU/RAM are not overloaded.

## Real generation command (sd-cli)

The backend builds this verified low-VRAM command for the default `470` preset:

```powershell
"C:\Users\Trabtor\Apps\Amuse\RuntimeStableDiffusionCpp\vulkan\sd-cli.exe" -M vid_gen --diffusion-model C:\Users\Trabtor\Apps\Amuse\Models\Diffusion\Wan2.2-TI2V-5B-Q4_K_M.gguf --vae "C:\Users\Trabtor\Documents\Default Project\rtbrts-unli-rice\models\wan2.2_vae.safetensors" --t5xxl "C:\Users\Trabtor\Documents\Default Project\rtbrts-unli-rice\models\umt5-xxl-encoder-Q4_K_M.gguf" -p "A neon-lit city street at night after rain, reflections shimmering on the pavement, slow cinematic dolly forward, soft fog, dramatic lighting, smooth motion, high detail" -n "blurry, low quality, distorted, ugly, watermark, static, deformed" -W 384 -H 224 --video-frames 16 --steps 4 --fps 16 --sampling-method euler --flow-shift 3.0 --cfg-scale 6 --offload-to-cpu --vae-tiling --vae-tile-size 256x256 -o "output\unli-rice.webm"
```

Use `.webm` for a browser-playable result; `.mp4` is not supported by this `sd-cli` build. For image-to-video (reference photo/video frame), the backend adds `--init-img`. If the GPU VAE runs out of memory, the backend automatically retries with the VAE on CPU/RAM; that path works but is much slower.

## Verified real generation

A real UI generation completed with the default preset and produced:

- `output\unli-rice-2026-12-20T19-14-55-223Z.webm`
- 384×224, duration 1.0s (16 frames at 16 fps), 4 steps
- `generate_video completed in 57.10s`
- Browser check: media request `200`, `readyState 4`, `384×224`, duration `0.5s`, no console errors

The first attempt with the GGUF alone failed because the VAE + text encoder were not installed; the full history is in `sample/GENERATION_ATTEMPT.txt`. Those files are now downloaded into `models\`, so generation runs for real. `sample/demo-sample.gif` is a UI preview only — it is not a model-generated video.

## Notes

- Wan2.2 TI2V-5B is a 720p@24fps-capable model (native 1280x704 recommended). 1080p option is labeled as max/upscale-ready; native generation is 720p.
- Video output format is `.webp`/`.webm`/`.avi` depending on sd-cli capabilities.
- This project is not affiliated with Alibaba / the Wan team.
