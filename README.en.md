# dsh-ark-image · Ark Image for DeepSeek Harness

English | [简体中文](./README.md)

A [DeepSeek Harness](https://github.com/deepseek-ai) (DSH) plugin that adds an image-generation control to the composer toolbar (right after the built-in “自动审查 / Auto review” button) and calls **Volcengine Ark** (火山方舟) **Seedream**, **OpenAI** (gpt-image etc.), **Google Gemini** (Nano Banana etc.) or any **OpenAI-compatible** gateway for **text-to-image** and **image-to-image**. Results are appended to the current conversation as image cards.

Tested on DSH 0.3.0-rc.1 desktop (Windows). No third-party npm dependencies. It can be installed in one click from a DSH custom plugin index (see [Installation](#installation)).

## Features

- **Text-to-image**: turn on the “照片生成” (Generate image) toggle, type a prompt in the composer and press Enter / the Send button. The prompt is routed to image generation instead of the chat model.
- **Inline toolbar**: the “照片生成” toggle, **+** (reference images), image-model dropdown, “重新生成” (regenerate) and the settings gear all live in the composer tool row, next to the built-in mode buttons. While a generation is running the row shows “生成中 · N 秒” + “取消” (Cancel) and hides the model/regenerate buttons to avoid wrapping.
- **Collapsible toolbar (0.7.0; switch-only since 0.7.1)**: a chevron button at the end of the image toolbar (pointing inward, to the left) collapses the whole row; what remains in place is just the **“照片生成” switch** plus an inward-pointing (right) chevron button (“展开照片生成选项”). The switch stays clickable while collapsed — when on, its track turns theme blue and the expand chevron turns blue too (the track pulses while generating); when off both are neutral grey. Click the chevron (or press Enter / Space) to expand everything back — switch, reference picker, model menu, regenerate and settings. Open model / regenerate menus are closed when collapsing, and the collapsed state is remembered in `localStorage` (`dsh-ark-image:dock-collapsed:v1`), surviving reloads; default is expanded.
- **Image-to-image**: click **+** to open the reference window (click to pick files, drop files, or paste images), **drag images straight onto the composer** (the row highlights and says “松手添加为参考图” / release to add; a toast “已添加 N 张参考图” appears and **+** gets a count badge), drag images from the conversation itself back onto the composer, or press **Ctrl+V** in the composer with an image on the clipboard. Up to 10 references (PNG / JPEG / WebP / GIF, ≤ 30 MB each).
- **Automatic reference compression**: ten 30 MB originals can reach ~400 MB as base64, far beyond the host's 64 MB request-body limit. When the combined base64 size of the references exceeds **56 MB**, adding them downscales the largest references pass by pass (longest side 2048 → 1440 → 1024, re-encoded as JPEG at quality 0.88, only kept when the result is smaller) until the total fits, then shows the toast “参考图已自动压缩”. References above the budget are replaced in place (width, height and size are updated; the thumbnail from the original is kept); no uncompressed copy is retained. The reference grid uses ≤ 320 px thumbnails and the lightbox shows the current image.
- **Multiple images per request (2 / 4)**: a “每次张数” (count) row at the bottom of the model menu offers 1 / 2 / 4 images (remembered locally). With 2 or 4, the host runs that many generations for the same prompt/references (**billed per image**) and appends each as its own result (footer “第 i / N 张”). If a later one fails, the images already produced are kept and the toast reports how many of N succeeded.
- **Model picker**: the dropdown lists image models only, with a built-in (unofficial) strength ranking and approximate 2K price; refresh the online list (`GET /models`) and add local model / endpoint IDs (`ep-…`). Text, image-to-image and vision-caption models can be bound separately, or left on “auto”.
- **Multiple providers (0.6.0)**: Settings → “模型与连接” now starts with a “模型厂商” (provider) dropdown: Volcengine Ark (native Ark protocol, the default — existing configs keep working), OpenAI (OpenAI-compatible protocol), Google Gemini (Gemini protocol) or Custom OpenAI-compatible (your own base URL). Switching provider swaps in its default Base URL and sample models; the saved API key is not switched with the provider (fill in the matching key for the new provider). OpenAI-compatible uses `POST /images/generations` (and `POST /images/edits` multipart when references are present); Gemini uses `POST /models/{model}:generateContent` with references as `inlineData` parts; the Ark protocol is unchanged.
- **Fallback when a model cannot read reference images**: a vision model first describes the reference images as text, then the text-to-image model generates; a hand-written reference description is the second fallback; `fallbackMode=off` disables this.
- **Results**: shown as DeepSeek-style image cards in the conversation; click for DSH's native image preview, right-click to save.
- **Regenerate**: the toolbar “重新生成 ▾” menu targets the conversation's **most recent request** — whether it succeeded, failed or was cancelled (same-prompt retry, retry with another model, load prompt/references back into the composer, etc.). The toolbar button only appears after the conversation has produced at least one image. In addition, **every generated photo** (including older ones) has a small “↻ 重新生成” button underneath that reruns *that photo's* prompt / references / model directly, without requiring the toggle to be on. Next to it is a **“＋ 用作参考图”** (use as reference) pill that brings that generated image back into the reference window, so you can write what to change in the composer and send — older photos included. There is also a **“✎ 改提示词”** pill that loads that photo's prompt and references back into the composer / reference window (it does not send anything or change the old result).
- **Duplicate-charge guard (idempotency)**: every generation carries a `clientRequestId`. Resubmitting the same request replays the completed result (`replayed: true`) or returns 409 “正在生成中” while running — the upstream API is not called twice.
- **Cancel & elapsed time**: the toolbar shows “生成中 · N 秒” and a Cancel button during generation; cancelling stops waiting and leaves the prompt back in the composer, with no image or record written.
- **Background tasks / reload recovery**: when a request times out or the connection drops, the task keeps running in the background and is polled via `/tasks` every 3 s; after a page refresh the pending task is restored from `localStorage` and followed to completion.
- **First-run guide & connection test**: with no API key configured, clicking “照片生成” opens Settings with a three-step guide; “测试连接” (Test connection) calls `GET {baseUrl}/models` only (free, no generation, does not save) and reports the address, model count and latency.
- **Error handling**: API errors, timeouts, missing permissions, unopened models, content moderation, oversized references, malformed / non-image responses, and oversized upstream responses or generated images (> 64 MB) are classified with actionable messages, without breaking the conversation.
- **Error recovery**: failed requests keep an “原样重试” (retry as-is) action that reuses the same request id; auth/permission errors offer an “打开设置” button; `ModelNotOpen` points to Settings or the model dropdown.
- **Results & storage manager**: the “结果与空间” (Results & space) tab of the Settings modal (next to “模型与连接” / Models & connection) shows result count/bytes, orphan file count and total image files on three stat cards. It offers a search box with a magnifier icon and a one-click clear × across prompts / reference notes (shown as “匹配 N / M 条”), a 4:3 thumbnail grid that starts with the latest 24 results (multi-image groups carry an “N 张” badge) and a “显示更多 / 收起” footer (+24 per click, shown as “显示 X / Y 条”), “清理旧结果” (delete old results, keeping the latest N — default 20, 1–200; multi-image groups are kept or deleted as a whole), “清理未引用文件” (remove unreferenced files) and per-item × delete (grouped results are labelled “共 N 张”). Every delete / cleanup asks for confirmation in a native dialog first (Cancel changes nothing); deleting a result also removes its image file and any reference copies no longer used by other results or the last request. The list loads up to the retention limit (200 results), so entries 101–200 can be searched, shown and deleted too.
- **Adaptive styling**: colours follow the DSH light/dark theme tokens; the toolbar also samples the brightness of the wallpaper behind it and uses a dark panel on dark wallpapers. Dark-theme pages always use light text — the wallpaper sample ignores DSH's dark overlays, so it no longer forces a light panel (which had turned the text black on bright-wallpaper new-session pages). Everything lives in its own Shadow DOM (tool row, settings, reference window, menus, toasts) and never intercepts clicks when no popup is open.
- **Hero page hint**: when a blank new conversation has no `sessionId` yet (cold-start hero with no session-level slot), a small hint under the composer says image generation will appear after the first message; a blank session with a `sessionId` (e.g. “新会话” clicked inside a workspace) already shows the controls.

## Installation

### A. DSH plugin market (custom index, one click)

DSH 0.3.0-rc.1 ships without built-in market indexes; add this repository's index once and the plugin shows up under **Discover**.

1. In DSH open **Plugins → Experimental plugins → Custom plugin index** (if not enabled yet).
2. Open **Plugins → Discover → Add index source** and paste one of:

   ```text
   https://raw.githubusercontent.com/WSdwl78/dsh-ark-image/main/market/index.json
   ```

   If `raw.githubusercontent.com` is unreachable (common on some networks), use the jsDelivr mirror:

   ```text
   https://testingcf.jsdelivr.net/gh/WSdwl78/dsh-ark-image@main/market/index.json
   ```

   Fallback mirror:

   ```text
   https://gh-proxy.com/https://raw.githubusercontent.com/WSdwl78/dsh-ark-image/main/market/index.json
   ```

   > jsDelivr's `@main` may serve a cached copy right after a release. To get the pinned 0.7.2 index immediately, use `@v0.7.2` instead of `@main`:
   > `https://testingcf.jsdelivr.net/gh/WSdwl78/dsh-ark-image@v0.7.2/market/index.json`

3. In Discover find **“火山方舟生图”** (English name **Ark Image**) → **Install** → confirm the source is the `WSdwl78/dsh-ark-image` Git commit → wait for installation.
4. Reload the DSH page. In an existing conversation the composer tool row should now show the “照片生成” toggle, **+**, the image-model dropdown and the gear. After the first successful image in this conversation the “重新生成” control also appears, and every generated photo gets a “↻ 重新生成” button below it.
5. Fill in your own Volcengine Ark API key (next section) and make sure the model you use is enabled for your account.

> Index entries pin a specific Git commit rather than following `main`; installation still fetches from GitHub. If GitHub is unreachable, use option B.

### B. Local directory install (fallback)

1. Clone or download and unpack this repository to a local folder.
2. In DSH choose “Add plugin” and select that folder; or install the local bundle with the plugin manager:

   ```text
   plugin_manager install_bundle { "target": "<absolute path to the plugin folder>" }
   ```

3. Reload DSH. The controls appear in the composer tool row as described above.
4. Plugin version is `0.7.2`, `engines.dsh` is `^0.3.0-rc.1` (only verified on DSH 0.3.0-rc.1).

> Updating the plugin: changing `lib/client.js` only needs a page refresh; changes to host-side files (`index.js` / `ark.js` / `model-insights.js`) need disabling + re-enabling the plugin or restarting DSH.

## Configuration

### Option 1 — Settings panel (recommended)

Click the gear in the composer tool row to open “生图设置”:

| Setting | Default | Description |
| --- | --- | --- |
| Provider (模型厂商) | `火山方舟` (Ark) | Volcengine Ark (native Ark protocol) / OpenAI (OpenAI-compatible) / Google Gemini (Gemini protocol) / Custom OpenAI-compatible. Switching fills in that provider's default Base URL and sample models; the saved API key does not switch with the provider. |
| API Key | empty | Stored only in local `data/config.json`. The config API never returns the plaintext key — only whether one is saved and its last 4 characters. One field for every provider (its label follows the selected provider). |
| Base URL | `https://ark.cn-beijing.volces.com/api/v3` | Supports self-hosted / proxy gateways; `http(s)` only, no credentials, query string or `#`. Switching provider fills in its default address; you can still edit it. |
| Text-to-image model | `auto` | A model ID or an endpoint ID (`ep-…`); empty / `auto` resolves automatically. |
| Image-to-image model | `auto` | Same; binding a model that accepts reference images is recommended. |
| Vision caption model | `auto` | Used for the fallback path (`/chat/completions`); may be `off` or a concrete model. |
| Local model list | `doubao-seedream-5-5-261028` | One per line (comma/space separated also ok); merged with the online list. The dropdown shows image models only. |
| Image size | `2K` | `1K` / `1.5K` / `2K` / `4K`, or `WxH` (e.g. `2048x2048`). OpenAI-compatible maps 1K/1.5K/2K to `1024x1024` and 4K to `2048x2048`, and sends `WxH` as is; Gemini ignores the size. |
| Output format | `jpeg` | `jpeg` / `png`; sent only for the Ark protocol (Seedream 4.0 does not accept this field). OpenAI / Gemini use the model default. |
| Timeout (seconds) | `180` | 10–600 s, total budget including the automatic retry. |
| Image-to-image auto-fallback | `auto` | `auto` enables the vision-caption / description fallback; `off` fails with the upstream error. |
| Add watermark | off | Sent as the upstream `watermark` field for the Ark protocol; not sent for OpenAI / Gemini. |

Changes take effect immediately after saving. “刷新模型列表” calls `GET {BaseURL}/models` and caches the result in `data/models-cache.json`. “测试连接” sends a free `GET {BaseURL}/models` request with the values currently in the form (it does not save) and reports success/failure. OpenAI-compatible uses `Authorization: Bearer`; Gemini uses `x-goog-api-key`; the model cache is keyed by provider + base URL.

### Option 2 — Config file / environment variables

1. Create `<plugin dir>/data/` and copy `config.example.json` to `data/config.json`.
2. Replace `apiKey` with your Ark API key (or leave it empty and set the `ARK_API_KEY` environment variable).
3. Adjust other fields as needed.

`data/` is in `.gitignore` — **never commit it**. Files under `data/`: `config.json` (contains the plaintext API key), `models-cache.json`, `results.json` (generation records), `tasks.json` (idempotency index, up to 200 entries), `images/` (generated images + reference copies).

Environment variables (optional):

- `ARK_API_KEY` — used when neither Settings nor `config.json` stores a key; a saved key takes precedence.
- `DSH_ARK_IMAGE_DATA_DIR` — override the plugin data directory (default `<plugin dir>/data`).

`.env.example` lists these; the plugin does **not** load `.env` files itself — pass the variables from your shell/wrapper, or use the Settings panel / `data/config.json`.

## Usage

### Text-to-image

1. Turn on the “照片生成” toggle in the composer tool row.
2. Type a prompt in the composer; press Enter or click Send (Shift+Enter still inserts a newline).
3. The result appears in the conversation as a “user prompt bubble + DeepSeek output image card”; the footer shows the mode and model ID.

### Image-to-image

1. Click **+** to open the “参考图” (reference images) window — click the dashed area to pick files, drop files into it, or paste images.
   - Or skip the window: **drag image files straight onto the composer** (or the tool row). The tool row switches to “松手添加为参考图” with a highlighted **+**; on release a toast says “已添加 N 张参考图” and **+** shows a count badge. Multiple images are supported; images already in the conversation can be dragged back onto the composer as references. Dragged text / non-image files are not captured and remain DSH's normal attachments.
   - Dropping **outside** the composer (e.g. on the conversation body) does not add a reference (it goes to DSH as usual). Dragging more than 10 references shows “参考图已满”.
   - Pressing **Ctrl+V** in the composer with an image on the clipboard adds it as a reference directly (toast “已添加 N 张参考图”) **after** the 照片生成 switch is turned on; when the switch is off, pasted images go to DSH as ordinary image attachments; plain-text paste is unaffected.
2. Up to 10 references, ≤ 30 MB each; remove them one by one or clear all in the window. When the combined base64 size exceeds **56 MB**, adding references automatically downscales the largest ones: longest side 2048 → 1440 → 1024 in successive passes, re-encoded as JPEG (quality 0.88), stopping as soon as the total is back within budget, with the toast “参考图已自动压缩：已把 N 张过大的图降分辨率压缩，避免发送被拒”. The compressed image replaces the original data URL in the window and no uncompressed copy is kept — if you need full detail, generate in smaller batches.
3. Keep typing your edit instruction in the main composer (the window syncs the draft live); click “生成图片” in the window, or close it and send from the composer.
4. The result footer shows “图生图 · model ID · N 张参考图”.

References are validated in the browser and again by `parseReference` on the host; any failure is shown in a toast / inside the window and no upstream request is made. Ten 30 MB files become roughly 400 MB once base64-encoded (+33%), so the 56 MB automatic-compression budget leaves headroom for JSON escaping and the host's 64 MB body limit. In rare cases (e.g. ten very large images still above budget after all three passes) the host rejects the request with 413 “请求内容过大” and asks you to remove references or use smaller files — no upstream generation is started.

### Preview & save

- Clicking an image opens DSH's native image preview (lightbox); right-click → Save / Save as… uses DSH's native menu.
- References are sent as `data:image/...;base64,...`; validation happens on the client and again on the host.

### Cancel, background tasks and reload recovery

- While generating, the toolbar shows “● 生成中 · N 秒” and a “取消” button. Cancelling stops waiting for the upstream result, puts the prompt back into the composer, and does not write an image or record. Whether Ark bills a cancelled request depends on Ark's own billing.
- On timeout or connection drop the task switches to background tracking (polling `GET /tasks` every 3 s); when it finishes the result is appended to the conversation with a toast. Refreshing/reopening the page restores the pending task from `localStorage` and keeps following it.
- “重新生成 ▾” targets the conversation's latest request (including failed/cancelled ones) with options: retry as-is, pick another model, drop references and use text-to-image, or load the prompt and references back into the composer. Failed/cancelled requests can be retried as-is too.

## Model selection (short version)

- Sources: online `/models` cache ∪ local model list ∪ explicitly bound models. `buildCatalog` merges and dedups.
- Explicit bindings win (even if not in the catalogue — handy for `ep-…` endpoints).
- `auto`: default order Seedream 5.5 → 5.0 Pro → 5.0 Flash → 4.0; when references exist `resolved.image` is used, otherwise `resolved.text`.
- A per-request model choice in the dropdown only applies to that `POST /generate` call.
- The built-in rank/price table (`lib/model-insights.js`) is **unofficial**: price is the approximate CNY cost of one 2K image, excluding tax/plan discounts — always check your Ark bill.
- Model IDs carry a date snapshot suffix (e.g. `-261028`); a model appearing in `/models` does **not** mean your account has enabled it. Ark returns 404 `ModelNotOpen` until you enable it in the Ark console.
- Seedream 4.0 does not accept `output_format`; the plugin sends that field only for Seedream 5.x.
- **Provider detection**: Ark looks for Seedream / SeedEdit / FLUX etc.; OpenAI-compatible looks for gpt-image / dall-e / image etc.; Gemini looks for gemini…image / nano-banana / flash-image / image-preview etc. Auto selection keeps the Ark ranking for Ark; for other providers it prefers the gpt-image / gemini image / nano-banana / flash-image / image-preview families.

### Other providers (0.6.0)

| Provider | Protocol | Default Base URL | Sample models (filled into “本机模型列表” on switch) |
| --- | --- | --- | --- |
| Volcengine Ark | `ark` | `https://ark.cn-beijing.volces.com/api/v3` | `doubao-seedream-5-5-261028` etc. (see above) |
| OpenAI | `openai` (OpenAI-compatible) | `https://api.openai.com/v1` | `gpt-image-2.6-sunburst` / `gpt-image-2.6-flare` / `gpt-image-2.5-sunburst` |
| Google Gemini | `gemini` | `https://generativelanguage.googleapis.com/v1beta` | `gemini-nano-banana-3` / `gemini-nano-banana-2.1` / `gemini-3.1-flash-image` / `gemini-3-pro-image` |
| Custom OpenAI-compatible | `openai` | your own (e.g. `https://your-gateway/v1`) | your own; must support `/images/generations` (and `/images/edits` when references are present) |

> Sample model names are a Dec-2026 reference point; providers add and retire models over time. Use “刷新模型列表” or type the model IDs your account can actually use. Of the above, only **Volcengine Ark** was tested end-to-end with a real key on this machine; the OpenAI / Gemini / Custom request shapes, auth and response parsing are covered by mocked-upstream integration tests in `tests/providers.test.mjs` (offline, free). If a real provider errors on first use, send the error detail and we can fix it.

## Host API

Base path: `/dsh-ark-image/api` (DSH webServer route).

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | Health probe |
| `GET /config`, `POST /config` | Read (key never returned) / save configuration |
| `POST /config/test` | Test `GET {baseUrl}/models` with the posted form patch (free, read-only) |
| `GET /models` | Refresh and return the model catalogue + resolved bindings |
| `POST /generate` | Generate; optional `clientRequestId` enables idempotency |
| `GET /tasks?sessionId=…&clientRequestId=…` | Task state: `running` / `done` / `failed` / `unknown` |
| `POST /cancel` | Cancel an in-flight task for `{ sessionId, clientRequestId }` |
| `GET /results?sessionId=…[&limit=N]` | Successful results (newest first; default 100, `limit` 1–200 clamped to the retention limit) + `total` + `limit` + `lastRequest` (latest request incl. failed/cancelled) |
| `GET /storage` | Result / orphan / image counts and byte totals |
| `POST /results/delete` | Delete one result (with its whole multi-image group) and its files |
| `POST /results/cleanup` | `{ "mode": "old", "keep": N }` keeps the newest N results (whole groups); `{ "mode": "orphans" }` removes unreferenced files |
| `GET /image/<file>` | Serve images / reference copies from `data/images/` |

Idempotency: the key is `sessionId` + `clientRequestId` (8–128 chars of `[A-Za-z0-9._:-]`). Resubmitting a running key returns 409 (`generation_in_progress`); a completed key replays the stored result with `replayed: true` without calling the upstream API. `data/tasks.json` keeps up to 200 completed entries.

Retries: only `429`, `5xx` and connection errors explicitly marked retryable are retried once (within the same timeout budget, same task). Content moderation (400/422), 401/403, `ModelNotOpen` and timeouts are not retried automatically. “Retry as-is” reuses the same `clientRequestId`.

## Limits & error handling

- **Limits**: up to 10 reference images, ≤ 30 MB each; prompt 8000 characters; reference note 2000 characters; `/generate` request body 64 MB; upstream text responses 64 MB; generated image download 64 MB; small JSON endpoints (`/cancel`, `/results/delete`, `/results/cleanup`) 256 KB; completed idempotency records 200; timeout 10–600 s.
- **Reference compression budget**: 56 MB of combined base64 data on the client; above it the largest references are downscaled (longest side 2048 → 1440 → 1024, JPEG 0.88) until the total fits. A request still over 64 MB is rejected by the host with 413 “请求内容过大” before any upstream call.
- **Classified errors** (toast + inline message; upstream detail folded under “查看上游错误详情”, with the request id shown separately): missing API key; 401/403 (offers “打开设置”); 429 (honours `Retry-After`, one automatic retry); output/input content moderation (never retried automatically; output blocks offer “原样重试” and are not written to the conversation); 404 `ModelNotOpen` (points to Settings or the model dropdown); other 404/400; oversized/too many references (blocked in the browser, re-checked by the host, then 413); 5xx / network errors (one automatic retry, then background tracking); timeouts (no automatic retry, background tracking, prompt and references kept); malformed / non-image responses or a generated image > 64 MB (nothing written); oversized upstream text responses → 502 `payload_too_large` “上游响应过大”; oversized generated images → 413 `image_too_large` “生成的图片过大”; duplicate submissions (409 while running, stored result replayed once completed).

## 0.3.0 performance & robustness changes

No layout or workflow changes; this release tightens memory use, re-rendering and race conditions around large references, large responses and slow environments.

**Host**

- **Bounded upstream reads**: `readResponseBuffer()` checks `Content-Length` first, then streams and cancels immediately when the cap is exceeded. Upstream text responses (model list, generation JSON, fallback chat) over 64 MB → 502 `payload_too_large`; generated image downloads over 64 MB → 413 `image_too_large`. `fetchText` no longer folds these into a generic network error.
- **Inbound request protection**: `/generate` keeps its 64 MB body limit; on overflow it pauses the request (`req.pause()`) and stops buffering, answering 413 “请求内容过大”. Small JSON endpoints (`/cancel`, `/results/delete`, `/results/cleanup`) are capped at 256 KB.
- **Earlier idempotency gate**: `parseReference` now runs after the idempotency check, so replays, concurrent 409s and cancelled repeats no longer decode base64 references first.
- **Memory & disk**: the in-memory completed-task index evicts the oldest entry beyond 200 (matching `tasks.json`); `scanImageFiles` stats files in parallel; “清理旧结果” keeps whole multi-image groups (`keptGroups`), never half a group.
- **Details**: `timeoutError(ms)` now reports seconds correctly (it was off by 1000×); `/health` reads `version` from `package.json` instead of a hard-coded value.

**Client**

- **Automatic reference compression & thumbnails**: see Image-to-image above. The grid renders ≤ 320 px thumbnails (`r.thumb || r.dataUrl`), so ten large references no longer put ten fully decoded bitmaps into the window.
- **Stale callbacks guarded**: `startGeneration` / `regenerateFromResult` use a `takenOver()` guard — a late completion/failure from an old request cannot clear a newer busy state, stop its polling or write the old prompt back into the draft. `restoreAfterFailure` only restores references/note while the reference session is still the current session (`refSession === sessionId`).
- **Sturdier overlays**: `ensureOverlayHost()` unmounts the old React root before rebuilding; `disposeApp` clears every polling timer; the reference window tracks its position with scroll/resize listeners, a cached composer element and a 900 ms fallback instead of calling `getBoundingClientRect` every frame; `dragover` hit rects are cached for 150 ms.
- **Fewer re-renders**: “生成中 · N 秒” is its own `BusyElapsedText` component ticking once per second, so the whole toolbar/menu no longer re-renders every second; wallpaper sampling reuses one canvas, coalesces `MutationObserver` callbacks with `requestAnimationFrame` and skips sampling while `document.hidden`; `ensureDockAnchor` takes a fast path when the anchor and host are already healthy.
- **Regenerate count**: `regenerateFromResult` now sends `count` — the original result's count (2 / 4) when known, otherwise the current “每次张数” setting.
- **Config saving**: saving and “测试连接” share one `buildConfigPatch` builder.

## 0.7.2 expanding no longer squeezes the session model selector into an icon

- **Problem**: after 0.7.0 added the collapse button, the expanded toolbar was 25px wider than before. DSH's composer row switches the session model selector to an icon-only trigger (`data-model-compact`) when “tools + trailing” no longer fit on one line. In conversations with a long model name (e.g. `1214 DeepSeek-V4.1-Flash Max`), expanding made that label collapse into a small symbol — looking like an odd extra thing had appeared.
- **Fix**: only trim the image toolbar's own width (DSH untouched): zero gap between inline buttons, slightly tighter horizontal padding / widths for the switch, `+`, gear and collapse button; in auto mode the model button now reads “Seedream 5.5” instead of “自动 · Seedream 5.5” (the full model name stays in the title tooltip and the menu); the dropdown chevron is 10px and tucked at the right edge.
- **Measured** (交接 conversation, expanded): demand 653px ≤ 656px available, so DSH stays out of compact mode and the right-hand “1214 DeepSeek-V4.1-Flash Max” label is shown again. The collapsed state (switch + right chevron), expand click, remembered state and keyboard accessibility are unchanged. On an even narrower row DSH still folds the model label by itself — that is its own adaptive behaviour.

## 0.7.1 switch-only collapsed state and inward chevrons

- **Only the switch remains when collapsed**: the 0.7.0 pill (image icon + “照片生成” label + status dot) is gone. Collapsing leaves just the “照片生成” switch (32px mini) and a right-pointing chevron button. The switch can be flipped while collapsed — no need to expand first.
- **Both chevrons point inward**: “缩小照片生成选项” (collapse) points left (`transform: rotate(90deg)`); once collapsed, “展开照片生成选项” (expand) points right (`rotate(-90deg)`) — both toward the inside of the toolbar.
- **On / busy cues**: when on, the switch track turns blue and the expand chevron turns theme blue too; while generating the track pulses (`ark-pulse`); when off everything is neutral grey.
- The remembered collapsed state (`dsh-ark-image:dock-collapsed:v1`), auto-closing of menus and keyboard accessibility (real `<button>`s with `aria-label` / `title`) are unchanged.

## 0.7.0 collapsible composer toolbar

- **Collapse / expand**: a new “缩小照片生成选项” (collapse image options) chevron button sits at the far right of the image toolbar, after the settings gear — it points inward (left). Clicking it collapses the whole row and leaves only the **“照片生成” switch** (32px mini, `role="switch"`, `aria-label="照片生成开关"`, still clickable) plus an inward-pointing (right) chevron button (`aria-label="展开照片生成选项"`, `aria-expanded="false"`). Both chevrons point inward: left when expanded, right when collapsed. Clicking the right chevron expands everything back: toggle, `+` reference picker, model menu, regenerate / cancel, settings and the collapse button.
- **On-state at a glance**: with the pill gone, the remaining switch shows the state: when “照片生成” is on the toggle track turns theme blue (`--ark-blue`) and the expand chevron turns blue too; when off both are neutral grey. While generating the track pulses (`ark-pulse`).
- **Nothing else changes**: collapsing only switches which toolbar controls are shown — the toggle state, chosen model, references and composer draft stay put. Any open model / regenerate menu is closed when collapsing (`menuOpen` / `regenMenuOpen` reset).
- **Remembered**: the collapsed state is stored in `localStorage['dsh-ark-image:dock-collapsed:v1']` (`'1'` / `'0'`, one global state shared by all sessions) and survives reloads / restarts; the default is expanded.
- **Keyboard accessible**: both the collapse and expand controls are real `<button>`s (Enter / Space) with `aria-label` and a `title` such as “照片生成：已开启 · 点击展开”.

## 0.6.0 multiple providers (OpenAI / Gemini / custom) & result-action hardening

- **Provider**: Settings → “模型与连接” starts with a “模型厂商” dropdown: Volcengine Ark (default, existing configs unchanged) / OpenAI / Google Gemini / Custom OpenAI-compatible. Switching applies that provider's default Base URL and sample models (the local model list is replaced too); the saved API key stays as it is and the hint asks for the new provider's key. `config.json` gains `provider` (missing → `ark`).
- **OpenAI-compatible protocol**: text-to-image `POST {baseUrl}/images/generations` (JSON, `n: 1`, `size`: 1K / 1.5K / 2K → `1024x1024`, 4K → `2048x2048`, `WxH` as is); with references `POST {baseUrl}/images/edits` (multipart: `model` / `prompt` / `n` / `size` / `image`, several refs → `image[]`). Reads `data[].b64_json` or downloads `data[].url`. One automatic retry on 429 honouring `Retry-After`; output format, watermark and quality are not sent (upstream defaults).
- **Gemini protocol**: `POST {baseUrl}/models/{model}:generateContent` with `x-goog-api-key`; references are sent as `inlineData` parts; `generationConfig.responseModalities = ['TEXT','IMAGE']`; the first image is read from `candidates[].content.parts[].inlineData`. Size / output format / watermark are not sent (decided by the model).
- **Vision fallback**: OpenAI-compatible uses `/chat/completions` (`image_url` data URLs); Gemini uses `generateContent` with `inlineData`; bind a “视觉转述模型” or use the hand-written reference note when there is no auto vision model.
- **Model catalogue & connection test**: OpenAI-compatible uses `GET {baseUrl}/models` + Bearer; Gemini uses `GET {baseUrl}/models` + `x-goog-api-key` (strips the `models/` prefix from returned names); the model cache is keyed by `provider + baseUrl`; `GET /config` now returns a `providers` array for the dropdown. Error messages use the selected provider's name instead of always saying “火山方舟”.
- **UI**: the settings title and toolbar aria-label changed from “火山方舟生图设置” to “生图设置”; a protocol note and hint line sit under the provider dropdown.
- **Result-action hardening** (finished earlier on dev, shipped in this release):
  - Delete / cleanup confirmation moved from `window.confirm` to a **themed in-modal confirm dialog** (`role="alertdialog"`, title “请确认” with a warning icon, 取消 / 确定; Esc, backdrop click and Cancel all cancel; nothing happens until 确定). Delete, cleanup-old and cleanup-orphans all use it.
  - Every result card gets a third pill, **“✎ 改提示词”** (edit prompt): loads that result's prompt and references back into the composer / reference window without sending or changing the old result. It shares the same `messageId` lookup as “↻ 重新生成” and “＋ 用作参考图”.
  - Clicking “＋ 用作参考图” again for an image that is already in the reference list no longer adds a duplicate: a toast says it is already there and the reference window opens.
  - A failed `messageId` lookup now distinguishes “record not found” from “failed to load the result (backend error)”, the latter with an error toast and detail.

## 0.5.0 settings tabs & UI polish

This release only touches the interface; the generation flow, endpoints and data formats are unchanged.

- **Settings split into tabs**: the modal now opens with a two-segment tab bar — “模型与连接” (Models & connection) and “结果与空间” (Results & space). The key, models and generation parameters stay in the first tab; the results manager gets its own tab, so cleanup controls are no longer buried at the bottom of a long form. The modal is 740 px wide with a realigned header, sections and “测试连接 / 撤销更改 / 保存配置” actions. Switching tabs scrolls back to the top and keeps unsaved form values.
- **Results & space refreshed**: three stat cards on top (results count/size, unreferenced files count/size, total image files/size); the search box gets a magnifier icon and, once it has text, a one-click clear × plus “匹配 N / M 条”; “清理旧结果” / “清理未引用文件” are right-aligned and the delete buttons use a lighter icon; the grid is now 4:3 rounded cards with a subtle hover lift, multi-image groups carry an “N 张” badge, and there are dedicated empty states for “no matches” (with a “清空搜索” link) and “no results yet”.
- **Reference window**: the title icon sits in a blue badge; the label no longer repeats “optional” (“参考图描述 可选”).
- **Responsive**: below 720 px the grid, stat cards and modal paddings tighten; transitions are disabled under `prefers-reduced-motion`. Everything still lives inside the Shadow DOM (`.ark-*`); no new dependencies and no global CSS. All of the above was checked on DSH 0.3.0-rc.1.

## 0.4.0 result actions & confirmation guards

This release adds everyday actions on generated results, protects destructive actions with confirmation, and lets the results list reach the full retention limit.

- **“＋ 用作参考图” (use as reference)**: every generated photo now shows this pill next to “↻ 重新生成”. Clicking it resolves the result by `messageId`, fetches the stored image from `data/images/` and feeds it through the exact same `addReferenceFiles()` path as drag / paste (30 MB cap, ≤ 320 px thumbnail, automatic compression above 56 MB, at most 10 references). On success a toast “已设为参考图” appears and the reference window opens (“参考图 1 / 10”). The prompt is **not** copied back into the composer — write what to change there (e.g. “把背景换成傍晚海边”) and send, with the “照片生成” toggle on; you can also add more references or click “生成图片”. Missing records, cleaned-up image files and fetch failures each get their own toast; switching to another conversation while it loads drops the add (`refSession` guard). Clicking an older “↻ 重新生成” pill still regenerates — the two actions are chosen by the clicked pill's text.
- **Search and paging**: the results manager has a search box (prompt / reference note, case-insensitive); the grid starts at the latest 24 results and the footer offers “显示更多 / 收起” (+24 per click) with “显示 X / Y 条”; when filtering it shows “匹配 N / M 条”, resets to 24 entries on every query change, and explains when nothing matches.
- **Delete / cleanup confirmation**: clicking a result's × or “清理旧结果” / “清理未引用文件” first opens a confirm dialog stating what and how much will be deleted and that it cannot be undone; Cancel leaves everything as is (native dialog in 0.4.0; replaced by the themed in-modal dialog in 0.6.0). Deleting one photo of a multi-image group names the group size and removes the whole group. If `window.confirm` throws or is unavailable the action is treated as cancelled (nothing is deleted).
- **Results list and `messageId` lookup cover the retention limit**: `GET /results` still defaults to 100 entries but accepts `?limit=` (1–200; invalid values fall back to the default, values above the retention limit are clamped to 200). The results manager and the `messageId` lookups for both “↻ 重新生成” and “＋ 用作参考图” request `limit=200`, so results 101–200 can be displayed, searched, deleted and reused. `GET /results` now also returns `total` and `limit`.
- **Enter in the search / keep-count inputs no longer submits Settings**: both inputs intercept Enter's default form submission, so searching cannot accidentally trigger “保存配置”; saving, “测试连接” and “撤销更改” still use their own buttons.

## Known limitations

1. **Blank hero page**: the controls attach to the session-level `conversation.input.left` slot. A blank “新会话” opened inside a workspace has a `sessionId` and shows the controls and hint; only a cold-start hero page with no `sessionId` cannot mount the slot — it shows a hint line instead.
2. **Upstream content moderation**: whether an image is blocked is decided by Volcengine Ark; the plugin does not try to bypass it. For false positives, retry as-is, switch image model, or reduce fidelity to the specific IP/character/style.
3. **Regenerate semantics**: toolbar “重新生成 ▾” follows the latest request (`data/last-requests.json`, one per conversation, up to 200 total; failed/cancelled requests count and are not written to `results.json` or the conversation). The per-photo “↻ 重新生成” reruns that result's own prompt / references / model (matched by `messageId`; the client requests `/results?limit=200`, covering the full retention limit of 200, and both the regenerate and use-as-reference pills share that lookup). Toolbar button appears only after the first successful image.
4. **“As-is” reuses the historical model**: if that model is gone, use “换个模型” or auto selection. Historical references depend on files in `data/images/` still existing.
5. **Model list ≠ enabled models** (see above); the list comes from the selected provider's `/models`, and Ark returns 404 `ModelNotOpen` for models your account has not enabled.
6. **Built-in rank/price are static references** and may become outdated; edit `lib/model-insights.js`.
7. **Message types**: prompts and results are written as standard `user/message` records so results remain visible after the plugin is disabled; the client maps records carrying `source.producer === 'dsh-ark-image'` into assistant image cards. DSH may include these messages in the model context.
8. Only the first image is kept if the upstream returns several. `output_format` / `watermark` / size are sent only for the Ark protocol; OpenAI-compatible sends `model` / `prompt` / `n` / `size` (plus references) and Gemini sends `contents` + `responseModalities` only, so output format and quality follow the model. Seedream 4.0 ignores `output_format`; reference/output sizes may be rescaled upstream.
9. **Local plaintext data**: `data/config.json` holds the API key as plaintext JSON (like many local plugins); the API never returns it. Do not commit or share `data/`. Per-session toggle state lives in `localStorage` (`dsh-ark-image:enabled-by-session:v1`) and falls back to in-memory in private mode.
10. **DSH compatibility**: relies on DSH 0.3.0-rc.1's `conversation.input.left` (falls back to `conversation.composer.dock` when no anchor), `conversation.chat.node`, `conversation.hero.frame` etc. Other DSH versions may need adaptation.
11. `set_plugin(enabled:false)` on DSH 0.3.0-rc.1 may require restarting the app to fully unload the client bundle; the plugin's own disposer removes its DOM, listeners and overlays.
12. **Market entry**: DSH 0.3.0-rc.1 has no built-in index source — add this repo's `market/index.json` URL once (see Installation). Both the index and the Git install need GitHub reachability (mirrors only proxy the index).
13. **Automatic reference compression trade-off**: triggered only when the added references exceed 56 MB in total. The browser re-encodes with canvas to JPEG (0.88), replacing the reference's data URL in place; no uncompressed copy is kept. Longest side is capped at 2048 / 1440 / 1024 in successive passes until the total fits. A request still over 64 MB is rejected by the host with 413. Grid thumbnails are ≤ 320 px; inspect the lightbox for detail. Compression is lossy — not suitable when original-pixel fidelity matters.
14. **“Use as reference” boundaries**: it fetches the result's current file in `data/images/`; if that file has already been cleaned up the toast says “这张生成图已经被清理” and nothing is added. Clicking the same pill again does not add a duplicate — a toast says it is already in the reference list and the reference window opens. The retrieved image goes through the same 30 MB / 10-reference / 56 MB compression rules and may be downscaled to JPEG. The action only adds a reference to the current conversation; it never rewrites the prompt or starts a generation by itself.
15. **Multi-provider coverage**: only **Volcengine Ark** was tested end-to-end with a real key (on this machine). OpenAI / Gemini / custom OpenAI-compatible request shapes, auth, response parsing and fallback are covered by mocked-upstream integration tests in `tests/providers.test.mjs` (offline), not by real accounts. Provider-specific knobs (`quality`, `aspectRatio`, output format, watermark) are not exposed in the UI yet; a custom gateway must support `/images/generations` (and `/images/edits` with references) — providers with other API shapes need a compatibility gateway. Model names, prices and availability change; always check the provider's console.

## Security & privacy

- This repository contains no real API keys, accounts, cookies, private keys, logs, caches, local absolute paths, proxy addresses or personal configuration.
- Real configuration is stored only on your machine (`<plugin dir>/data/config.json` or the `ARK_API_KEY` env var); `data/`, `.env`, key files and logs are gitignored.
- The plugin sends generation requests only to the `baseUrl` you configure; it does not read or upload browser cookies or other local files. Reference images are sent only when you explicitly add them and generate.

## License

MIT — see [LICENSE](./LICENSE).
