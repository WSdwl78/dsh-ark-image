# dsh-ark-image · 火山方舟生图

[English](./README.en.md) · 简体中文

DeepSeek Harness（DSH）插件：在对话输入框的工具行（「自动审查」旁边）加入「照片生成」开关、参考图 `+`、生图模型下拉和「重新生成」菜单。调用火山方舟（Volcengine Ark）Seedream `/images/generations` 做**文生图**与**图生图**，生成结果以图片卡片直接显示在当前对话中。

在 DSH 0.3.0-rc.1 桌面版上验证；无第三方 npm 依赖。支持在 DSH「自定义插件索引」中一键安装（见下方「安装」）。

## 功能

- **文生图**：开启「照片生成」后，在主输入框按 Enter 或点发送按钮即走生图流程（不会被当普通聊天发送）。
- **布局**：`照片生成` 开关、`+`（参考图）、生图模型下拉、`重新生成` 和设置齿轮都并进输入框工具行，排在「自动审查」后面同一排；生成中只显示「生成中 · N 秒」+「取消」，模型与重新生成暂时收起以免换行。
- **图生图**：点工具行 `+` 打开参考图小窗，可点选、拖入文件、粘贴图片；也可以把图片**直接拖到对话输入框**（或工具行区域）：工具行会变成「松手添加为参考图」并高亮 `+`，松手即加为参考图，支持一次拖入多张，也能把对话里已生成的图片拖回输入框当参考图。在输入框里按 **Ctrl+V** 粘贴剪贴板里的图片也会直接加为参考图（纯文本照常粘贴）。小窗实时显示主输入框的草稿。参考图会转成 `data:image/...;base64,...` 随请求提交。
- **一次出多张（2 / 4 张）**：模型下拉底部多了一行「每次张数」，可选 1 / 2 / 4 张（本机记住）；选 2 或 4 时服务端对同一提示词 / 参考图连续发起对应次数的生成（**按张计费**），逐张写入会话并各自成为一条结果（footer 标「第 i / N 张」）；中途某张失败时已生成的照常保留，并提示只生成了 k / N 张。
- **模型选择**：工具行模型下拉只列**生图模型**，内置实力排名与 2K 单图约价（非官方参考）；支持在线刷新（`GET /models`）与本地模型/推理接入点 ID；文生图、图生图、视觉描述模型可分别绑定，也可选「自动」。
- **图生图降级**：绑定到不支持参考图输入的模型时，不直接放弃：先尝试视觉模型把参考图转述成文字再用文生图模型生成；没有视觉模型时可用小窗里的「参考图描述」；`fallbackMode=off` 可关闭。
- **结果输出**：图片以 DeepSeek 输出样式的图片卡片显示，点图打开 DSH 原生预览，右键可保存。
- **重新生成**：工具行「重新生成 ▾」针对本会话最近一次请求——成功、失败或被取消都算，支持原样重生成、换模型重生成、去掉参考图改用文生图、把提示词和参考图载回输入框修改；失败/取消的请求同样可以按原样重试。旧图与原记录不变。**工具行的「重新生成」按钮只在本会话成功生成过至少一张照片后才出现**；同时**每张生成过的照片下方**（包括升级前已生成的老图）都有一个「↻ 重新生成」小按钮，点它直接按那张照片当时的提示词 / 参考图 / 模型重跑一次，不需要先再生成一张，也不要求「照片生成」开关处于开启。
- **防重复扣费（幂等）**：每次生成都带一个请求 id（`clientRequestId`）。同一个请求重复提交时，已完成的结果直接回放（`replayed: true`），进行中的请求返回 409「正在生成中」，不会再次调用上游；超时、连接中断、刷新后都不会盲目重发。
- **取消生成与耗时显示**：生成中工具行显示「生成中 · N 秒」，旁边多出「取消」按钮；点「取消」后后台任务停止等待，提示词退回输入框，不写入图片和记录。
- **后台任务与页面解耦**：等待超时或请求连接中断后，任务转为后台跟踪（每 3 秒查一次 `/tasks`），完成后自动写入会话并提示；期间刷新或重开页面，会从 `localStorage` 找回未完成任务并继续跟踪，不丢已付费的图。
- **首次配置引导与测试连接**：未配置 API Key 时点「照片生成」会直接打开设置并显示三步引导；设置页新增「测试连接」（只请求 `/models`，不生成、不扣费），显示连通地址、模型数与耗时。
- **错误恢复**：错误提示保留「原样重试」（找回同一个请求 id）；Key/权限类错误给「打开设置」按钮；模型未开通的提示改为指引到设置或工具行模型下拉换模型后重试。
- **独立样式与弹层**：工具行、设置、参考图小窗、菜单、toast 全部使用独立 Shadow DOM；浮层 `z-index` 位于壁纸层与普通 UI 之上，无弹窗时不拦截任何点击。
- **错误处理**：
- **结果与空间管理**：设置弹窗底部「结果与空间」区显示结果条数 / 占用、未引用文件与图片总数；可「清理旧结果」（保留最近 N 条，默认 20，可填 1–200）、「清理未引用文件」；下方列出最近 24 条结果缩略图，可逐条点 × 删除（同一组多张会整组删除；删结果会连带删除对应图片文件与参考图副本）。API 报错、超时、无权限、模型未开通、内容审核拦截、参考图过大、返回异常等都有明确分类和可操作提示，不中断整个对话。

## 文件结构

```text
dsh-ark-image/
├─ package.json          # DSH 插件清单 / exports / engines.dsh
├─ icon.svg              # 插件图标（Plugin Manager 用）
├─ locale/{en,zh}.json   # 插件显示标题与描述
├─ cordis.patch.yml      # DSH bundle patch
├─ config.example.json   # 配置文件模板（复制到 data/config.json 后填写）
├─ .env.example          # 环境变量模板（可选）
├─ .gitignore
├─ LICENSE
├─ README.md
├─ market/
│  ├─ index.json         # DSH 自定义插件索引（「发现」页一键安装用）
│  └─ icon.svg           # 索引卡片图标
└─ lib/
   ├─ index.js           # host 插件：HTTP 路由、方舟调用、落盘、写入会话
   ├─ ark.js             # 纯函数：配置、能力推断、模型选择、请求/错误映射
   ├─ client.js          # 浏览器端：工具行、模型菜单、参考图小窗、设置、toast、重新生成
   └─ model-insights.js  # 4 个 Seedream 模型的实力排名与约价参考
```

## 安装

### 方式 A：DSH 插件市场（自定义插件索引，一键安装）

DSH 0.3.0-rc.1 的插件市场通过**自定义插件索引**实现，DSH 本身不内置任何索引源。把本仓库的索引 URL 添加一次后，「发现」页就会列出本插件；之后点「安装」即可。

1. 在 DSH 打开 **插件 → 实验性插件 → 自定义插件索引**（若尚未开启）。
2. 打开 **插件 → 发现 → 添加索引源**，填入：

   ```text
   https://raw.githubusercontent.com/WSdwl78/dsh-ark-image/main/market/index.json
   ```

   如果 `raw.githubusercontent.com` 访问不了，可改用同一份索引的镜像（国内网络更常用）：

   ```text
   https://testingcf.jsdelivr.net/gh/WSdwl78/dsh-ark-image@main/market/index.json
   ```

   备用镜像：

   ```text
   https://gh-proxy.com/https://raw.githubusercontent.com/WSdwl78/dsh-ark-image/main/market/index.json
   ```

   不同网络的可用性不一样；如果某个镜像打不开，换另一个即可（`cdn.jsdelivr.net` 在部分网络下也可能被重置）。

   > 刚发布新版本时 jsDelivr 的 `@main` 可能有缓存（仍显示旧版 0.1.0）。想立刻拿到 0.2.0，可把镜像地址里的 `@main` 换成 `@v0.2.0`：
   > `https://testingcf.jsdelivr.net/gh/WSdwl78/dsh-ark-image@v0.2.0/market/index.json`；过一阵缓存刷新后 `@main` 也会跟上。

3. 在发现页找到「火山方舟生图」（英文名 **Ark Image**）→ 点 **安装**，确认弹窗中的来源是 `WSdwl78/dsh-ark-image` 的 Git commit；等待安装完成。
4. 安装后刷新 DSH 页面（必要时按 DSH 提示重载/重启）。进入一个已有会话，输入框工具行（紧跟在「自动审查」后面，与输入框按钮同一排）应出现「照片生成」开关、`+` 参考图、生图模型下拉和设置齿轮；**本会话成功生成过照片后**，工具行还会多出「重新生成」，每张生成过的照片下方也有「↻ 重新生成」。
5. 按下一节「配置」填入自己的火山方舟 API Key，并确认所用模型已开通。

> 索引条目固定到本仓库的某个 Git commit，而不是随 `main` 分支漂移。DSH 安装时会访问 GitHub 拉取该 commit；如果网络不可达，请用方式 B。DSH 0.3.0-rc.1 没有内置「插件市场」索引源，所以第一次需要手动添加索引 URL——这是 DSH 本身的设计，不是本插件额外要求。

### 方式 B：本地目录安装（备用）

1. 将本仓库克隆或下载并解压到本机一个目录（下称 `<插件目录>`，需为本机绝对路径）。
2. 在 DSH 的插件页用「添加插件」选择该目录；或使用插件管理工具安装这个本地 bundle：

   ```text
   plugin_manager install_bundle { "target": "<插件目录的绝对路径>" }
   ```

   Windows 上把 `<插件目录的绝对路径>` 换成资源管理器里复制的完整路径；如果路径里的反斜杠放进 JSON，需要按 JSON 规则写成 `\\`。

3. 安装后刷新 DSH 页面（必要时按 DSH 提示重载/重启）。
4. 进入一个已有会话，输入框工具行（紧跟在「自动审查」后面，与输入框按钮同一排）应出现「照片生成」开关、`+` 参考图、生图模型下拉和设置齿轮；**本会话成功生成过照片后**，工具行还会多出「重新生成」，每张生成过的照片下方也有「↻ 重新生成」。

> 插件版本 `0.2.0`，`engines.dsh` 为 `^0.3.0-rc.1`（只在 DSH 0.3.0-rc.1 上验证过）。每个人的火山方舟 API Key、账号与已开通模型需要自己配置。
>
> 更新本插件代码时：只改 `lib/client.js` 刷新页面即可；改了 host 侧文件（`index.js` / `ark.js` / `model-insights.js`）需要先停用再启用插件，或重启 DSH。

### 维护插件索引

- 索引文件：`market/index.json`（DSH 插件市场索引格式 1）；索引源 URL 指向它，图标用同目录 `icon.svg` 的相对路径。
- 版本条目固定到发布时的 Git commit。更新插件时：修改代码并提交 → 更新 `market/index.json` 的 `version`、`publishTimestamp`、`commit` → 提交并推送。
- 插件包的显示元数据在 `package.json` 的 `icon`、`exports["./icon"]`、`exports["./locale/*.json"]` 和 `locale/en.json`、`locale/zh.json`（`meta.title` / `meta.description`）；详情页未另设 `meta.detail`，使用仓库 README。

## 配置

### 方式一：设置面板（推荐）

点输入框工具行的齿轮打开「火山方舟生图设置」：

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| 火山方舟 API Key | 空 | 仅保存在本机插件数据目录的 `data/config.json`；配置接口不会回传明文，只显示是否已保存和尾 4 位 |
| Base URL | `https://ark.cn-beijing.volces.com/api/v3` | 支持自建/代理网关；只接受 `http(s)`，不能包含账号密码、查询串或 `#` |
| 文生图默认模型 | `auto` | 可填模型 ID 或推理接入点 ID（如 `ep-…`），留空/`auto` 为自动识别 |
| 图生图默认模型 | `auto` | 同上；建议绑定明确支持参考图输入的模型 |
| 视觉描述模型 | `auto` | 图生图降级时用 `/chat/completions` 转述参考图；可以填 `off` 或具体模型 |
| 本机模型列表 | `doubao-seedream-5-5-261028` | 每行一个，也支持逗号/空格分隔；与在线模型列表合并去重；下拉只展示生图模型 |
| 图片尺寸 | `2K` | `1K` / `1.5K` / `2K` / `4K`，或 `宽x高`（如 `2048x2048`） |
| 输出格式 | `jpeg` | `jpeg` / `png`（Seedream 4.0 不接受此字段，见限制） |
| 单次超时（秒） | `180` | 10–600 秒，含自动重试的总预算 |
| 图生图自动降级 | `auto` | `auto` 开启视觉转述/手写描述降级；`off` 直接报错 |
| 在图片上添加火山方舟水印 | 关 | 传给上游 `watermark` 字段 |

保存后立即生效。设置页的「刷新模型列表」调用 `GET {BaseURL}/models`，成功后写入 `data/models-cache.json`；没有刷新过也可以只用「本机模型列表」和默认模型。

设置页底部的「测试连接」会先用**当前表单里**的 Base URL / API Key 请求一次 `GET {BaseURL}/models`（免费、不生成、不写配置）：成功显示「连接成功 已连上 \<地址\>，看到 N 个模型，耗时 X ms」，失败则给出对应错误与建议。还没有配置 Key 时，表单顶部会显示三步引导：粘贴 Key → 点「测试连接」确认可用 → 点「保存配置」。

### 方式二：配置文件 / 环境变量

1. 创建 `<插件目录>/data/`，把 `config.example.json` 复制为 `data/config.json`。
2. 把 `apiKey` 的占位符替换成自己的方舟 API Key（或留空并设置环境变量 `ARK_API_KEY`）。
3. 其他字段按需修改。字段含义见上表。

`data/` 已在 `.gitignore` 中，**不要提交**。默认数据文件（都位于 `data/`）：

| 文件 | 内容 |
| --- | --- |
| `config.json` | 配置（**含 API Key 明文**，仅本机） |
| `models-cache.json` | 最近一次在线模型列表缓存 |
| `results.json` | 生成记录（提示词、模型、参考图索引等） |
| `tasks.json` | 已完成任务的幂等索引（`sessionId` + `clientRequestId` → `resultId`，最多 200 条）：同一请求再次提交时直接回放结果，不再调用上游 |
| `images/` | 生成的图片与参考图副本 |

环境变量（可选）：

- `ARK_API_KEY`：当设置/`config.json` 没有保存 API Key 时使用；保存里的 Key 优先。
- `DSH_ARK_IMAGE_DATA_DIR`：把插件数据目录覆盖到别的位置（默认为 `<插件目录>/data`）。

`.env.example` 列出了上述变量。**插件不会自动读取 `.env` 文件**：请用 shell/启动包装器把变量传给启动 DSH 的进程，或直接使用设置面板 / `data/config.json`。

## 使用

### 文生图

1. 打开工具行「照片生成」开关。
2. 在输入框输入提示词；按 Enter 或点发送（Shift+Enter 仍是换行）。
3. 结果以「用户提示词气泡 + DeepSeek 输出图片卡片」显示在对话中；下方 footer 写明「文生图 · 模型 ID」。

### 图生图

1. 点工具行 `+` 打开「参考图」小窗；点击虚线区域或拖入 PNG/JPEG/WebP/GIF，或粘贴图片。
   - 也可以不打开小窗：把图片文件**直接拖到主输入框**（或工具行区域）。拖到输入框上方时工具行显示「松手添加为参考图」并高亮 `+`；松手后 toast 提示「已添加 N 张参考图」，`+` 出现数字角标。一次可拖入多张；对话里已生成的图片也能拖回输入框当参考图。拖入文字或非图片文件不会被接管，仍按 DSH 默认作为普通附件。
   - 拖到输入框**之外**（例如对话正文区）不会加为参考图（仍走 DSH 默认的普通附件）；参考图满 10 张后再拖会提示「参考图已满」。
   - 在输入框里按 **Ctrl+V**：先打开「照片生成」开关后，剪贴板里是图片（截图、复制的图片）时会直接加为参考图并提示「已添加 N 张参考图」，不再当成 DSH 的图片附件；开关关闭时仍走 DSH 的普通图片附件；纯文本粘贴不受影响。
2. 单张 ≤ 30 MB、最多 10 张；可逐张移除或清空。
3. 主输入框继续输入修改要求（小窗会逐字同步草稿）；点小窗「生成图片」，或关闭小窗后直接按主输入框发送。
4. 结果 footer 会标注「图生图 · 模型 ID · N 张参考图」。

参考图会先经过浏览器端校验，再由 host 端 `parseReference` 复核；任何一步失败都会在 toast 和小窗内提示，不会发起上游请求。

### 输出、预览与保存

- 生成完成后，提示词与结果写入当前会话；图片连同参考图副本保存在 `data/images/`。
- 点图片打开 DSH 原生图片预览（灯箱）；右键图片使用 DSH 原生菜单「下载 / 另存为…」保存。
- 关闭或失效插件后，已写入会话的图片与记录仍由 DSH 原生消息展示，不会丢失。

### 取消、后台任务与刷新恢复

- **耗时与取消**：生成中工具行状态显示「生成中 · 3 秒」这样的实时秒数，旁边出现「取消」按钮；点「取消」调用 `POST /cancel`，后台任务停止等待，提示词/参考图退回输入框，不写入图片和记录。这次被取消的请求仍会作为「上次请求」保留，可在「重新生成」里原样再试。
- **超时不再丢图**：单次等待到预算（默认 180 秒）后不会重发请求，而是转入后台跟踪：工具行显示「后台生成中 · N 秒」，每 3 秒查一次 `GET /tasks`，任务完成后自动把结果写入对话并弹出「文生图完成」提示。
- **刷新/重开页面可恢复**：开始生成后，客户端会把 `clientRequestId`、开始时间、提示词摘要存进 `localStorage`（键 `dsh-ark-image.pending.<sessionId>`）。刷新页面或重开 DSH 后，只要打开该会话，工具行会恢复「后台生成中 · N 秒」并继续轮询，完成后自动回填结果。
- **不会重复扣费**：等待超时、网络中断、刷新页面都复用同一个 `clientRequestId`；即使上次请求其实已在服务端完成，「原样重试」也只会回放已保存结果（`replayed: true`），不会再次调用上游。
- **找不到任务时**：轮询连续查不到任务（如 DSH 进程重启导致内存中的在途任务丢失）会给出提示并结束等待，已完成的图片落盘不受影响；可查看会话或重新生成。

### 重新生成

有两种入口，互不影响：

- **工具行「重新生成 ▾」**：以**本会话最近一次请求**为准——不管那次是成功、失败还是被取消（`GET /results?sessionId=…` 的 `lastRequest` 字段，来自 `data/last-requests.json`）。**只有本会话成功生成过至少一张照片后该按钮才出现**（刚进一个没生成过照片的会话，工具行只有「照片生成」开关、模型下拉、`+` 和设置齿轮；第一次成功生成后按钮出现），按钮只看「本会话有没有生成过的照片」，不要求「照片生成」开关处于开启。
- **每张生成过的照片下方「↻ 重新生成」**：客户端渲染结果卡片时在图片下方追加的按钮（行内代码样式，由全局 `<style id="dsh-ark-regen-link-style">` 上色）。点它直接按**那张照片自己**的提示词 / 参考图 / 模型重新生成一次，不需要先再生成一张（升级前生成的老照片也有这个入口）。点击时从消息节点的 `data-chat-node-key`（`…:ark-image-result<messageId>`）取回 messageId，再在 `GET /results?sessionId=…` 的结果里按 `messageId` 找到对应记录，走同一套 `regenerateFromResult`；找不到记录（被清理 / 不在当前会话）会 toast「找不到这张图片的记录」。与工具行按钮一样，不要求「照片生成」开关开启。

工具行菜单的选项：

| 选项 | 行为 |
| --- | --- |
| 原样重新生成 | 沿用上次请求的提示词、参考图（含参考图描述）和模型（优先沿用上次的 `requestedModel`；没有记录则自动匹配），生成一张新图 |
| 换个模型重新生成 | 打开模型子菜单（自动 + 4 个 Seedream），选中后立即用该模型生成 |
| 去掉参考图，改用文生图 | 仅当上次请求带参考图时出现；保留提示词，不带参考图重新生成 |
| 载入提示词和参考图修改 | 把上次提示词填回输入框、把历史参考图取回参考图小窗（同时恢复参考图描述）；**不自动发送**，改完再按发送或「生成图片」 |

- 菜单顶部预览会标出这次请求的结局：「上次成功」「上次失败」「上次已取消」「上次仍在生成」；失败时同时显示原因（「失败原因：…」），取消时提示「上次已取消，没有生成图片；可以按原样再试一次」。
- 失败或取消不会写入 `results.json` 与对话历史（不占相册），但会成为「上次请求」：下次点「重新生成」仍以那次要求的提示词、参考图（含描述）与模型为准。
- 旧图、旧记录不会被替换或修改；新结果另存为一条新记录。
- 重新生成同样带 `clientRequestId`，支持取消与后台跟踪；失败后点「原样重试」会复用同一个请求 id，避免重复扣费。
- 菜单支持键盘（↑/↓/Home/End/Enter，Esc 关闭/返回）和点击外部关闭；打开菜单或子菜单时不会遮住发送按钮。
- 失败（如模型未开通、内容审核、限流）不会写入历史；错误提示可手点「原样重试」（仅对可重试错误显示），也可以直接再用「重新生成」按上次请求（必要时换模型 / 去掉参考图）再试。
- 失败/取消请求的临时参考图（`data/images/<uuid>-ref-N.*`）会在下一次请求或该请求重试成功后被清理；若已缺失，会提示改用「去掉参考图」或载入后手动重选。
- 升级前已存在的结果没有请求记录，此时工具行菜单仍退回「最近一次成功结果」（`results[0]`），行为与旧版一致；而**每张照片下的「↻ 重新生成」**靠 `messageId` 关联 `results.json` 里的结果，升级前的老照片同样可用。

## 模型选择逻辑

代码位于 `lib/ark.js` 的 `deriveCapabilities` / `buildCatalog` / `resolveModels` 和 `lib/model-insights.js`。

1. **模型来源**：在线缓存（`/models`）∪ 本机模型列表 ∪ 三个模型绑定字段里显式填写的模型；`buildCatalog` 去重并合并来源。
2. **能力识别**：优先读模型条目的显式 `capabilities`；否则读 `domain` / `task_type` / `modalities` 等字段，再按模型族名兜底（Seedream/SeedEdit/FLUX 等视作图像模型；视频/音频/向量模型排除）。视觉模型需能读图且不是纯生图模型。
3. **显式绑定优先**：设置里文生图/图生图/视觉模型非空时直接使用，即便它不在目录里（方便填 `ep-…` 推理接入点 ID）。
4. **自动选择**：默认 Seedream 5.5 分数最高，其后为 5.0 Pro / 5.0 Flash / 4.0；`refs.length > 0` 时用 `resolved.image`，否则用 `resolved.text`。
5. **本次请求临时覆盖**：工具行模型下拉的选择只作为本次 `POST /generate` 的 `textModel` / `imageModel`，不写回全局设置，也不影响其他会话。
6. **下拉过滤**：只展示生图模型，按内置 `insight.rank` 排序；未收录或无法识别的 `ep-…` 模型排在后面，显示「未评级 · 以账单为准」。

### 内置模型参考表（非官方）

排名是插件作者按模型代际、定位、编辑能力等做的综合参考，**不是官方评测**；价格为 2K 尺寸、成功输出单张的人民币约价，不含税费与套餐折扣，**实际以方舟账单为准**。参考：[官方模型价格](https://docs.volcengine.com/docs/ark/model-pricing?lang=zh)、[Seedream 5.0 套餐计费说明](https://docs.volcengine.com/docs/large-model-of-image-generation/package-billing-instructions?lang=zh)、[Seedream 5.0 Flash 模型详情](https://ark.volcengine.com/region:cn-beijing/model/detail?Id=doubao-seedream-5-0-flash)。

| 排名 | 模型（模型 ID） | 定位 | 2K 单图约价 |
| --- | --- | --- | --- |
| #1 | Seedream 5.5（`doubao-seedream-5-5-261028`） | 旗舰全能：精准编辑、多轮稳定、复杂文字 | ≈ ¥0.23/张 |
| #2 | Seedream 5.0 Pro（`doubao-seedream-5-0-pro-260628`） | 专业编辑：图层拆分、精准改图、多参考 | ≈ ¥0.60/张 |
| #3 | Seedream 5.0 Flash（`doubao-seedream-5-0-flash-260915`） | 快速高性价比：批量草稿、日常插画 | ≈ ¥0.12/张 |
| #4 | Seedream 4.0（`doubao-seedream-4-0-20260415`） | 上代稳定：通用插画、成本可控 | ≈ ¥0.20/张 |

参考图计费因模型而异（5.5 约 ¥0.05/张；5.0 Pro 首张免费、第 2 张起约 ¥0.02/张；Flash/4.0 免费），以官方账单为准。榜单只匹配已知模型族；其他生图模型仍会出现在下拉里，按「未评级」排列。

> 模型 ID 是带日期快照的后缀（如 `-261028`）；不带日期的别名可能返回 `InvalidEndpointOrModel.NotFound`。**模型出现在目录里不代表当前账号已开通**：未开通时 Ark 返回 404 `ModelNotOpen`。请到[火山方舟控制台](https://console.volcengine.com/ark)的「开通管理」为账号开通对应模型。刚开通后调用接口可能短暂仍报 `ModelNotOpen`（传播延迟，实测从 1–2 分钟到约 10 分钟不等），稍等后重试即可，不必重复开通。
>
> **Seedream 4.0 不接受 `output_format`**：带该字段会返回 400 `InvalidParameter`，因此插件只给 Seedream 5.x 发送 `output_format`；4.0 固定返回模型默认格式（实测 JPEG，2048×2048）。设置里的「输出格式」对 4.0 不生效，尺寸仍由 `size` 控制。

## 图生图接口适配

调用 `POST {baseUrl}/images/generations`，单张参考图用字符串，多张用 data URL 数组：

```json
{
  "model": "doubao-seedream-5-5-261028",
  "prompt": "用户提示词",
  "image": "data:image/jpeg;base64,...",
  "response_format": "url",
  "output_format": "jpeg",
  "size": "2K",
  "watermark": false
}
```

- 参考图由客户端读取为 data URL；host 端 `parseReference` 再校验格式和大小（PNG/JPEG/WebP/GIF，单张 ≤ 30 MB，最多 10 张）。
- 响应优先取 `data[].url` 下载（只有与 Base URL 同源时才附 `Authorization`，第三方签名 URL 不带 Key），也兼容 `data[].b64_json`；下载字节用 magic number 嗅探实际类型，限制 ≤ 64 MB。
- 单个请求只取第一张可用结果。结果保存到 `data/images/<id>.<ext>`（参考图存为 `<id>-ref-N.<ext>`），随后写入当前会话。
- `text-fallback` 结果 footer 会标注「图生图→文生图（参考图由视觉模型转述 / 参考图由文字描述替代）」。

### 不支持参考图时的降级

仅当上游返回 400/422 且错误文本符合「不支持图片/参考图输入、仅支持文本」等条件（排除 401/403/429/超时），并且设置 `fallbackMode=auto` 时触发：

1. **视觉转述**：用 `visionModel`（或自动解析出的视觉模型）调用 `/chat/completions`，把参考图转述为画面描述，再用 `textModel` 生成；
2. **手写描述兜底**：视觉转述不可用时，使用参考图小窗里的「参考图描述（兼容降级时使用）」；
3. 两者都没有则返回明确错误；`fallbackMode=off` 时直接报错。

默认的 Seedream 5.5 直接接受 `image` 字段，通常不会走到降级。

### 幂等、任务查询、取消与测试连接接口

除原有的 `GET /config`、`POST /config`、`GET /models`、`POST /generate`、`GET /results`、`GET /image/<file>` 外，新增：

| 接口 | 说明 |
| --- | --- |
| `POST /generate` 的 `clientRequestId` | 可选，8–128 位 `[A-Za-z0-9._:-]`；客户端每次生成用 UUID。带此字段才启用幂等（键为 `sessionId` + `clientRequestId`）。 |
| 同一键再次 `POST /generate` | 进行中 → `409`（`code: generation_in_progress`）；已完成且结果仍在 → `200`，`replayed: true`，返回同一结果，不调用上游；上次已失败或结果已被清理 → 作为一次新的生成执行。 |
| `GET /tasks?sessionId=…&clientRequestId=…` | 返回 `{ ok, state: 'running' \| 'done' \| 'failed' \| 'unknown', ... }`；`done` 带 `result / appended / persistWarning`，`failed` 带错误对象（失败状态在 10 分钟 TTL 内可查）；客户端每 3 秒轮询。 |
| `POST /cancel` | `{ sessionId, clientRequestId }`。任务在途 → 中止等待并返回 `{ ok: true, cancelled: true, alreadyDone: false }`；已完成 → `{ alreadyDone: true, result, … }`；没有该任务 → `{ cancelled: false, message }`。 |
| `POST /config/test` | 用请求体里的补丁（未给的字段沿用已保存配置）请求一次 `GET {baseUrl}/models`，返回 `{ ok, connected, baseUrl, modelsCount, latencyMs }`；只读，不写配置、不生成、不扣费。 |
| `GET /results?sessionId=…` 的 `lastRequest` | 除 `results`（成功相册，最新在前）外还返回本会话最近一次请求（成功/失败/取消/进行中），由 `lib/ark.js` 的 `publicLastRequest` 归一化；没有记录时为 `null`。见下方「上次请求记录」。 |

**上次请求记录**：每次 `POST /generate` 在调用上游前就把请求写入 `data/last-requests.json`（每个会话只留最近一条，全局最多 200 条，定期清理最旧项）：`{ requestId, clientRequestId, sessionId, prompt, referenceNote, mode, requestedModel, model, createdAt, status: 'running' | 'done' | 'failed' | 'cancelled', error: { code, title, message, hint } | null, resultId, references: [{ file, mediaType, name }] }`。成功时 `references` 换成正式结果参考图；失败或取消时保留本次请求的临时参考图文件供「原样重新生成」，下一次请求或该请求重试成功时清理。`GET /results` 以公开形态返回 `lastRequest`（`references[].url` 为 `/image/<file>`），不暴露本机文件路径或临时前缀。

**重试策略**：只有 `429`、`5xx` 与服务端明确标记可重试的连接错误才会自动重试 1 次（仍在单次超时预算内），且沿用同一个任务；`400/422` 内容审核、`401/403`、模型未开通、请求超时都不自动重试。用户点「原样重试」也复用同一 `clientRequestId`：若上次已在服务端完成，会直接回放结果；若仍在进行中，会返回 409 并转入后台跟踪；只有上次确实失败时才重新生成。

**后台任务生命周期**：`POST /generate` 的处理与 HTTP 连接解耦——客户端断开、刷新或等待超时都不会中止已发往上游的调用（只有 `POST /cancel`、插件停用/卸载或 DSH 进程退出会中止）。已完成任务记录（最多 200 条）写入 `data/tasks.json`，DSH 重启后仍可回放；在途任务只存在于进程内存中，进程退出即丢失（客户端轮询会提示找不到任务）。「上次请求」另存 `data/last-requests.json`，DSH 重启后仍在，所以重启后「重新生成」仍以最近一次请求（含失败/取消）为准。

## UI、样式隔离与 wallpaper 兼容

- 生图控件注册在 DSH 的 `conversation.input.left` 插槽（输入框工具行、排在「自动审查」之后）：组件返回一个隐藏锚点 `[data-ark-dock-anchor]`，真正的 dock 宿主（Shadow Root）由 `ensureDockAnchor()` 插到锚点后面并带 `data-ark-inline`，因此和「工作区内修改」「自动审查」同一排；没有锚点时兜底回退到旧的 `conversation.composer.dock`。内容通过 React `createPortal` 渲染进 Shadow Root；样式全部在 Shadow DOM 内，类名均以 `.ark-` 为前缀，不注入全局 CSS。
- **颜色自动适配**：`--ark-*` 颜色走 DSH 主题 token（`--dsw-alias-*`，成功/警告/错误用 `--dsw-alias-state-*`），软色与描边用 `color-mix()` 从主色派生。JS 的 `syncArkTheme()`（1.2s 定时 + `MutationObserver` 监听 `body` 的 `data-ds-dark-theme` 等属性）在宿主上挂 `data-ark-dark`：弹层与工具行随 DSH 深/浅主题切换；并从 `#dsh-wallpaper-engine-layer` 的 video/img 采样工具行背后区域的平均亮度（≤105 判深），深色壁纸用深色面板；深色主题一律白字，不再因亮壁纸采样强制浅色面板（采样没算上 DSH 的暗色蒙层，深色主题 + 亮壁纸的新会话页曾因此把文字误判成黑色）。照片下的「↻ 重新生成」入口也用 `--dsw-alias-brand-primary-*` 上色。
- **文案精简**：设置面板、参考图小窗、模型/重新生成菜单与 toast 的说明句统一缩短（例如设置页副标题「填好 Key 和模型，保存即生效。」、Base URL 提示「默认方舟地址；可填代理网关，仅 http(s)，不带查询参数。」）。
- **工具行按钮观感**：开关、＋、生图模型、重新生成、齿轮都是无边框的透明文字/图标按钮（hover 或展开时才出现浅底），和 DSH 原生的「自动审查」等文字按钮同一风格；不再用厚实的胶囊底。
- 参考图小窗、设置面板、模型/重新生成菜单、toast 在 body 级独立 Shadow DOM 中渲染；无弹窗时宿主 `pointer-events: none`、无命中面积。弹窗打开时才由遮罩临时接收点击，Esc/关闭/点遮罩后释放。
- 层级（由低到高）：wallpaper `.we-layer`（负 z-index）→ DSH 主界面 → 插件工具行/浮层根（`2147482000`）→ 参考图/设置遮罩（`2147482020`）→ 自带灯箱（`2147482040`）→ toast（`2147482100`）。壁纸不会遮住插件浮层，插件也不会用常驻全屏层挡住壁纸。
- 与 wallpaper 插件同装时：壁纸仍可见且可交互；打开参考图小窗后壁纸在实底遮罩后仍正常显示；关闭小窗后主界面和壁纸事件恢复。
- **拖入 / 粘贴参考图**：参考图小窗的 `.ark-refwin` 根会认领文件拖拽；主输入框这边由工具行组件在 window 捕获阶段注册 `dragenter`/`dragover`/`dragleave`/`drop`/`paste`：只接管「落在输入框卡片或工具行 ±16px 内、带图片文件（`Files` 或 `application/x-dsh-file` token）」的拖放和「输入框内带图片的粘贴」，claim 时 `preventDefault` + `stopImmediatePropagation`，交给 `addDroppedReferenceFiles`；非图片、区域外不拦截，仍走 DSH 原生流程。`drop` 的 `dataTransfer.files` 为空时会再从 `dataTransfer.items` 的 file 项兜底。粘贴会先看 `clipboardData.items` 里 `image/*` 的 file 项，再看 `files`；不是图片就不拦。
- **Hero 提示**：`conversation.hero.frame`（hoc / root）注册 `dsh-ark-image-hero-hint` 层：`hero` 为真时在输入框上方叠一行小提示——工具行里已有 dock 时显示「照片生成：开关就在工具行里；把图片拖进或粘贴到输入框可加为参考图。」，没有 dock 时显示「照片生成：发一条消息开始对话后，输入框工具行就会出现入口。」

## 生命周期与清理

- host 的路由通过 `ctx.webServer.register` 注册并在 `ctx.effect` 中注销；停用/卸载时会中止在途请求，但保留 `data/` 中的图片与记录。
- client 在 `ctx.effect` 中注册槽位和输出节点定义，清理函数会注销它们、取消定时器、移除 dock 与 body 级 Shadow host、卸载 React 根。
- 生成结果以 DSH 标准 `user/message` + 附件写入；插件定义只负责把带 `source.producer === 'dsh-ark-image'` 标记的结果映射为 assistant 图片卡片。插件失效时这些消息退回 DSH 原生图片消息，仍能查看与预览。
- 在 DSH 0.3.0-rc.1 上，`plugin_manager set_plugin(enabled:false)` 可能需要重启 DSH 才卸载已加载的 client bundle；插件自身 disposer 已覆盖 DOM/监听/浮层清理。
- 「照片生成」开关按 `sessionId` 存在 `localStorage` 的 `dsh-ark-image:enabled-by-session:v1` 键里（关闭会话项时删除），刷新/重启后保留；其他会话读取各自状态。

## 错误处理

统一错误对象：`{ code, title, message, hint, detail, requestId, status, retryable }`。前端通过 toast + 行内提示展示；toast 停留 24 秒；上游错误原文折叠在「查看上游错误详情」中，`Request id` 单独显示。

| 场景 | 提示与处理 |
| --- | --- |
| 未配置 API Key | 「尚未配置火山方舟 API Key」，不发请求 |
| 401 / 403 | API Key 无效或没有权限；提示可点「打开设置」，并用设置页「测试连接」验证 Key 与 Base URL |
| 429 | 限流/额度不足；尊重 `Retry-After`，自动重试一次 |
| 输出图内容审核（`OutputImageSensitiveContentDetected.PolicyViolation` 等） | 明确说明被拦的是输出图片、可能误判、本次未生成且未写入对话；给出「原样重试」手动按钮与 Request id；不自动重试、不绕过审核 |
| 输入图/提示词内容审核 | 分别提示换图或改写提示词 |
| 404 `ModelNotOpen` | 「这个模型未开通」；提示可点「打开设置」改用已开通模型，或在工具行模型下拉里改选后重试；到方舟控制台开通，刚开通可能短暂传播延迟 |
| 其他 404 / 400 | 检查模型 ID、接入点、Base URL 或生图参数；400 支持降级场景除外 |
| 参考图过大/过多 | 本地先拦截（单张 > 30 MB / 超过 10 张），host 端再校验 |
| 5xx / 网络错误 | 5xx 自动重试一次（同一任务，不会重复扣费）；仍失败可点「原样重试」；连接/读取中断但任务仍在后台时，自动转入后台跟踪 |
| 超时 | 默认 180 秒；超时后不自动重试，转入后台跟踪（工具行「后台生成中 · N 秒」），可点「取消」；提示词/参考图保留，之后可重试或调大超时 |
| 返回异常/非图片/生成图 > 64 MB | 明确提示，不写入对话 |
| 写入会话失败 | 图片仍保存在 `data/images/` 与 `results.json`，UI 提示；不丢图 |
| 生成中重复发送 / 同一请求重复提交 | 同会话已有在途任务时提示稍候；同一 `clientRequestId` 重复提交：进行中返回 409「正在生成中」，完成后直接回放结果 |
| 取消生成 | 点工具行「取消」→ `POST /cancel` 中止后台任务，提示「已取消生成」，提示词退回输入框，不写入图片和记录 |

限制常量（`lib/ark.js` 的 `LIMITS`）：最多 10 张参考图、单张 30 MB、提示词 8000 字、参考图描述 2000 字、请求体 64 MB、生成图 64 MB；超时 10–600 秒。上游 429/5xx/连接错误自动重试 1 次（共享总超时预算）；超时不自动重试。

## 已知限制与取舍

1. **空白新会话页**：生图控件挂在会话级 `conversation.input.left`（自动审查旁）。在主界面工作区里点「新会话」时这个空白会话已有 `sessionId`，控件与提示都会出现；只有还没有任何 `sessionId` 的冷启动 Hero 页拿不到会话级插槽，此时在输入框下方显示一行提示「照片生成：发一条消息开始对话后，输入框工具行就会出现入口。」。
2. **上游内容审核**：是否拦截由火山方舟决定，插件不会自动规避或绕过；如被误判可手动「原样重试」、换生图模型或降低对具体 IP/角色/画风的还原度。
3. **重新生成的两类入口**：工具行「重新生成 ▾」只跟本会话**最近一次请求**走（`data/last-requests.json` 每会话只留最近一条——失败/取消也算，但不写入 `results.json`、不占相册、不进对话历史）；每张照片底下的「↻ 重新生成」则按**那张结果自己**的提示词 / 参考图 / 模型重跑（记住的是结果，不是失败请求），旧照片同样有。工具行按钮只在本会话成功生成过至少一张照片后出现；照片按钮随结果卡片渲染，只要还能查到那条结果记录就可用（按 `messageId` 关联，最多取该会话最近 100 条）。升级前没有请求记录的结果，工具行菜单回退为“最近一次成功结果”。
4. **「原样」沿用历史模型**：若上次用的模型已下线/换名，可改用「换个模型」或自动匹配。历史参考图依赖 `data/images/` 中对应文件仍在；丢失时可改用「去掉参考图」或载入后重选。
5. **模型列表不代表已开通**：目录来自方舟 `/models`，当前账号未开通的模型仍可能出现，调用后返回 404 `ModelNotOpen`；不会生成图片或写入对话。
6. **内置排名/价格为静态参考**：可能随官方调价/新模型过时；以方舟控制台与账单为准。可在 `lib/model-insights.js` 更新。
7. **输出消息类型**：为兼容 DSH 并保证插件卸载后仍能查看，提示词与结果都写成标准 `user/message`；结果带 `source.producer` 标记由客户端映射为 assistant 图片卡片。DSH 可能把这两条计入模型上下文；插件失效时回退为普通图片消息。
8. **只取第一张结果**：如果上游一次返回多张，只写入第一张可用图片。
9. **输出格式**：Seedream 4.0 忽略 `output_format`，固定返回默认 JPEG；参考图与输出可能被上游缩放，具体尺寸以返回为准。
10. **数据在本地明文**：`data/config.json` 中的 API Key 是本机明文 JSON（与许多本地插件一致），接口永不回传明文；请勿提交/分享 `data/`。`localStorage` 的按会话开关在隐私模式或被禁用时只在当前页面内存有效。
11. **图生图降级链路**：默认 Seedream 5.5 直接支持参考图，降级是为绑定到不支持图片输入的模型准备的；该链路主要由单元测试与代码路径覆盖，真实上游的视觉转述质量取决于你配置的视觉模型。
12. **插件卸载**：DSH 0.3.0-rc.1 的 `set_plugin(enabled:false)` 可能要重启应用才真正卸载 client bundle；插件的清理逻辑本身会移除自己创建的 DOM、监听与浮层。
13. **DSH 版本兼容**：本插件依赖 DSH 0.3.0-rc.1 的 `conversation.input.left`（无锚点时回退 `conversation.composer.dock`）、`conversation.chat.node` 等接口；其他 DSH 版本可能需要适配。
14. **插件市场入口**：DSH 0.3.0-rc.1 不带内置索引源。需要先在「发现」页添加本仓库 `market/index.json` 的索引 URL（见「安装」），之后才能一键安装；索引和 Git 安装都依赖能访问 GitHub（索引可用上面的 jsDelivr / gh-proxy 镜像；安装本身仍要能访问 GitHub）。
15. **幂等与后台任务的边界**：幂等键只在同一 `sessionId + clientRequestId` 内生效；`tasks.json` 最多保留最近 200 条已完成记录，超出后旧键的回放失效。在途任务只在 DSH 进程内存里——DSH 重启/崩溃后正在生成的图无法找回（轮询会提示“没有找到正在进行的任务”），已落盘的图片与记录不受影响。取消或超时只是停止等待，已发往上游的请求是否计费以火山方舟账单为准；插件保证的是不再发起重复的上游调用。

## 安全与隐私

- 本仓库不包含真实 API Key、账号数据、Cookie、私钥、日志、缓存、本地绝对路径、代理地址或个人配置。
- 真实配置只保存在本机 `<插件目录>/data/config.json`（或环境变量 `ARK_API_KEY`）；`data/`、`.env`、`config.json`、日志和密钥文件均在 `.gitignore` 中。
- 插件只向你在设置/配置中指定的 `baseUrl` 发送生成请求；不会读取或上传浏览器 Cookie、其他本地文件。参考图只有在你主动添加并发送生成时才作为请求内容发送到该 Base URL。
- 公开仓库不随附本地测试、验收截图、录屏或运行记录；这些属于开发机本地产物，不在发布包内。
