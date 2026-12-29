# Changelog

每个版本同时保留中文与 English 两小节；`scripts/release-notes.mjs` 会取出版本对应小节作为 GitHub Release 的正文。
Every version keeps a Chinese and an English section together; `scripts/release-notes.mjs` turns that section into the GitHub Release body.

## 1.27.1

### 中文

**安装或升级后请重启 DSH**，让 Host 和界面同时更新。

- 安装清单新增对 DSH Desktop 0.4.0-rc.2 的支持，保留原有的 0.2.x 兼容范围
- 重新生成或重试较早的回答时，插件从对应提问分叉，保留原对话的后续消息。最后一轮仍可原地重新生成
- 修复流式回答结束时报错、自动朗读失败，以及旧请求结束时新请求的停止按钮消失的问题。断流保留已收到的文字并提供重试
- 生成期间上翻阅读时保持滚动位置。单轮用量跟随点击的回答，统计首 token 时间时排除搜索状态，输出速度只使用有计时和输出记录的轮次
- 附件和语音转写各自跟随原草稿。文件读取中禁止发送，拼音选词不会提前提交，窄屏长模型名不再遮挡控制按钮
- 重开面板或重启 DSH 后恢复未发送的文本和图片附件。读取中断或本地内容丢失时标明失效附件，避免漏发
- 设置支持方向键切换标签。Tab 跳过隐藏的操作，Esc 先收起语言或音色菜单，再关闭设置
- 缺少朗读凭据或音频为空时显示提示。取消朗读或转写请求时，Host 会停止对应的后台任务
- 附件按 UTF-8 字节截断，计入整个请求的 4 MiB 上限。DSH 未设默认模型时仍可使用手动选择的可用模型
- 重名导出自动编号。JSON 保留思考内容、耗时与上下文统计。导入区分同一提问的不同回答，存储写入失败时保留当前列表并提示
- 新增流式对话、附件、语音、备份和 Host 路由回归测试

### English

**Restart DSH after installing or upgrading** to load the new Host and UI together.

- The bundle now accepts DSH Desktop 0.4.0-rc.2 alongside the existing 0.2.x range.
- Regenerating or retrying an earlier answer forks from its question and preserves later messages. The latest answer still regenerates in place.
- Fixed stream completion, auto-read and cancellation races. Interrupted answers keep their partial text and offer a retry.
- Scrolling up pauses automatic following. Usage panels show the selected turn. Search status no longer counts as a first token, and output speed pairs tokens with measured durations.
- Unsent text files and images return to the right draft after a restart. Missing or interrupted attachments are marked and block sending until removed.
- Arrow keys switch Settings tabs. Tab skips hidden actions. Escape closes a language or voice list before closing Settings.
- Missing read-aloud credentials and empty audio now show an error. Disconnecting cancels pending speech synthesis and transcription requests.
- Attachments and transcripts stay with their original drafts. File reads and IME composition prevent premature sends. Long model names leave the controls usable on narrow screens.
- Attachment excerpts respect UTF-8 byte limits and the 4 MiB request budget. Explicit model choices work without a profile default.
- Repeated exports receive unique filenames. JSON restores reasoning, timings and context statistics. Import keeps different answers to the same question and reports storage failures before changing the list.
- Added regression tests for streaming, attachments, speech, backups and Host routes.

## 1.27.0

### 中文

- 状态条上的「N 轮」「X tok」「缓存命中」现在是可点击的，打开 DSH 风格二级面板
- **会话统计**：`N 轮 · M 条`，模型用时、工具调用用时（本插件无工具，固定 0）、首 token 平均（TTFT）、输出速度（TPS）
- **Token 用量**：精确总数（千分位），缓存命中（一位小数）、未缓存输入、缓存读取、输出
- 开始记录每轮「总耗时」与「首 token 延迟」：`elapsed` / `ttft` 写进消息，TTFT 取平均、TPS 用输出 token ÷ 生成耗时；老会话或导入会话没有这些字段时显示 `—`
- 面板与 DSH 二级面板对齐：标题 + 右侧汇总、分隔线、左标签右数值的紧凑行
- 测试：263 条断言（两个面板的数值、开关与 Esc 关闭）
- README 新增两张二级面板截图

### English

- The "N rounds", "X tok" and cache-hit items in the stats line are now clickable and open DSH-style secondary panels
- **Session stats**: `N rounds · M messages`, model time, tool time (always 0 — this plugin has no tools), average first-token latency (TTFT) and output speed (TPS)
- **Token usage**: exact total with thousands separators, cache-hit share (one decimal), uncached input, cache read and output
- Each turn now records its total duration and first-token latency (`elapsed` / `ttft` on the message); TTFT is averaged and TPS divides output tokens by generation time; older or imported conversations show `—`
- The panels mirror DSH's: title plus a summary on the right, a divider, and compact label/value rows
- Tests: 263 assertions (both panels' values, opening and Esc to close)
- Added two secondary-panel screenshots to the README

## 1.26.1

### 中文

- 输入框控制条按 DSH 排布：左侧是「＋」上传按钮，随后是思考 / 联网开关；右侧依次是模型选择、麦克风、发送
- 附件图标由回形针换成 DSH 风格的「＋」，上传功能不变
- README 预览图重新生成（设置页页脚显示 v1.26.1）

### English

- Re-arranged the composer controls to match DSH: the "+" attach button on the left followed by the thinking / search toggles, and the model chip, microphone and send button on the right
- The attach icon is a DSH-style "+" instead of a paperclip; uploads behave the same
- Regenerated the README previews (the settings footer reads v1.26.1)

## 1.26.0

### 中文

- 移除输入框下方的「内容由 AI 生成，请仔细甄别」，换成 DSH 风格的状态条：左侧 `N 轮`，中间 `X tok · 缓存命中 Y%`，右侧是上下文圆环
- 上下文圆环从输入框内移到状态条里，输入框右侧只保留附件 / 麦克风 / 发送；点圆环仍然打开上下文面板
- 状态条在没有消息、没有用量时自动隐藏，语音转写时显示「识别中…」；窄屏下三组内容居中换行
- 测试：251 条断言（新增状态条：轮次、累计 token、缓存命中、圆环位置、旧提示消失）
- README 全部预览图重新生成（设置页页脚已显示 v1.26.0）

### English

- Replaced the "Content is AI generated" disclaimer under the composer with a DSH-style stats line: `N rounds` on the left, `X tok · cache hit Y%` in the middle and the context ring on the right
- The context ring moved out of the composer into the stats line; the composer's right side keeps only attach / mic / send, and clicking the ring still opens the context panel
- The stats line hides itself when there are no messages or no usage, shows "Transcribing…" while recording, and wraps centered on narrow screens
- Tests: 251 assertions (stats line: rounds, total tokens, cache hit, ring placement, old disclaimer gone)
- Regenerated all README previews (the settings footer now reads v1.26.0)

## 1.25.1

### 中文

- 重新生成 README 里的全部预览图（深色 10 张 + 浅色 1 张，1650×1080）：补上操作胶囊、模型选择、用量面板、「一键到底」，以及设置里的朗读音色行
- 预览图统一用 1.2 倍缩放渲染，文字更清晰；截图仍由 `dsh-tools/make-screenshots.js` 从真实组件生成，动画在预览页里停用

### English

- Regenerated all README preview images (ten dark, one light, 1650×1080): they now show the action capsule, model picker, usage panel, jump-to-bottom button and the read-aloud voice row in settings
- Previews render at 1.2× for crisper text; they are still produced from the real components by `dsh-tools/make-screenshots.js`, with animations disabled on the preview pages

## 1.25.0

### 中文

- 新增「一键到底」浮动按钮：消息滚离底部超过 240px 时，输入框右上方浮出圆形按钮，位置与输入框右缘对齐
- 点击后按 **280ms 线性**滚回底部（`prefers-reduced-motion: reduce` 时直接跳转，不做动画）；按钮本身用 `0.28s linear` 淡入淡出，滚回底部后自动隐藏
- 样式测试新增守卫：`.cd-jump` 必须是 `opacity .28s linear` 过渡，`.cd-jump-on` 才允许 `opacity:1`
- 测试：244 条断言（滚离底部显示、点击线性滚到底、到底后隐藏）
- README 预览新增「一键到底」截图

### English

- Added a **jump-to-bottom** floating button: once the messages scroll more than 240px away from the bottom, a round button appears above the composer, aligned with the composer's right edge
- Clicking it scrolls back over **280ms linearly** (`prefers-reduced-motion: reduce` jumps without animation), the button fades with `0.28s linear` and hides once the bottom is reached
- The stylesheet test now requires `.cd-jump` to use an `opacity .28s linear` transition and only `.cd-jump-on` to reach `opacity:1`
- Tests: 244 assertions (shown when scrolled up, linear scroll to the bottom, hidden at the bottom)
- Added a jump-to-bottom screenshot to the README preview

## 1.24.0

### 中文

- 上传限制对齐官方 App：每条对话最多 **50 个附件**，**图片 ≤ 64 MB**，**文本类文件 ≤ 32 MB**（App 对 PDF/Word/PPT 的 100 MB 上限不在本插件解析范围内）
- 文本附件正文改存 IndexedDB（`files` 对象仓库）：localStorage 里只留文件名/大小，50 个大文件也不会撑爆 5 MB 配额
- 发给模型的每份附件正文最多 200 KiB，超出自动截断并标注；完整内容仍保留在本地
- JSON 导入里内联的附件正文会自动迁移到 IndexedDB；JSON / Markdown / 官方格式导出都会把正文读回来写入
- Host 的导出请求体上限从 4 MB 提到 64 MB，大附件导出不再 413
- 测试：239 条断言（300 KB 附件进 IDB、请求截断、localStorage 仍很小、33 MB 文本 / 65 MB 图片被拒）

### English

- Upload limits now match the official app: up to **50 attachments** per conversation, **images ≤ 64 MB** and **text files ≤ 32 MB** (the app's 100 MB cap for PDF/Word/PPT is outside this plugin's parsing support)
- Text attachment bodies moved to IndexedDB (the `files` store): localStorage keeps only names and sizes, so 50 large files cannot blow the 5 MB quota
- Each attachment sends at most 200 KiB to the model, marked as truncated, while the full body stays local
- Inline bodies imported from JSON are migrated into IndexedDB automatically; JSON, Markdown and official-format exports read the bodies back
- The Host export request limit rose from 4 MB to 64 MB so large attachments no longer hit 413
- Tests: 239 assertions (300 KB attachment in IndexedDB, request truncation, small localStorage, 33 MB text and 65 MB image rejected)

## 1.23.1

### 中文

- 修复只发图片时发送按钮不可用：禁用条件原先只看输入框文本，现在文本为空但带附件时也允许发送
- 测试：229 条断言（新增「只带图片时发送按钮可用」）

### English

- Fixed the send button being disabled when only images are attached: the disabled state used to look at the draft text alone, and now allows sending when the text is empty but attachments exist
- Tests: 229 assertions (added "an image without text enables the send button")

## 1.23.0

### 中文

- 新增「导出 DeepSeek 格式」：生成与官方 App 导出同结构的 ZIP（`manifest.json` / `user.json` / `chat_session_index.json` / `chat_sessions/<uuid>.json` + `_files/`），消息按 `parent_id` 串链、`current_message_id` 指向末条，片段用 `REQUEST` / `RESPONSE` / `THINK` / `FILE`
- 图片从本地图片库写入 `_files/`；文件名缺扩展名时按 MIME 自动补 `.png/.webp/.gif/...`
- 页面内组装 ZIP（有 `CompressionStream` 用 deflate，否则 stored），新增 Host 路由 `/chat-replica/export-official` 写入「导出位置」，文件名为 `deepseek_data-YYYY-MM-DD.zip`
- 修复读取 ZIP 时只收固定扩展名导致「无扩展名附件」丢失的问题
- 真实数据复验：30 个会话、1056 条消息、154 张图片导出再导入，逐会话对比 0 差异
- 测试：228 条断言（官方格式导出 + 导入回环、扩展名补全、Host 写盘）

### English

- Added **Export DeepSeek format**: a ZIP laid out like the official app export (`manifest.json` / `user.json` / `chat_session_index.json` / `chat_sessions/<uuid>.json` plus `_files/`), with messages chained by `parent_id`, `current_message_id` pointing at the last one and `REQUEST` / `RESPONSE` / `THINK` / `FILE` fragments
- Images are written from the local image store into `_files/`; names without an extension get one from the MIME type
- The ZIP is assembled in the page (deflate when `CompressionStream` exists, stored otherwise) and a new Host route `/chat-replica/export-official` writes it into the export folder as `deepseek_data-YYYY-MM-DD.zip`
- Fixed reading archives that only accepted fixed extensions, which dropped attachments whose names had none
- Re-verified with real data: 30 conversations, 1056 messages and 154 images exported and imported back with zero per-conversation differences
- Tests: 228 assertions (official-format export plus import round-trip, extension completion, Host write)

## 1.22.0

### 中文

- 新增图片上传：回形针接受图片，最长边缩到 1600px（WebP，原图 ≤400KB 且不超尺寸时保留原图），存进本地 IndexedDB（`deepseek-chat-ui-images`）
- 聊天气泡显示缩略图，点击打开大图灯箱，Esc 或点遮罩关闭；图片多时自动换行
- 导入 DeepSeek 官方导出 ZIP 时，`FILE` 片段里的 `is_image` 附件会从 ZIP 解出并存进图片库，历史记录里直接显示；非图片附件仍是文件名标签
- 发给模型的文本会带一行「【图片】文件名」提示（当前模型接口是纯文本，不会解析图片内容）
- 测试：222 条断言（上传图片→发送→缩略图→灯箱 Esc，及导入 ZIP 内图片→缩略图）

### English

- Added image upload: the paperclip accepts images, downscales them to a 1600px long edge (WebP; the original is kept when it is ≤400KB and already small enough) and stores them in local IndexedDB (`deepseek-chat-ui-images`)
- Chat bubbles show thumbnails; clicking opens a lightbox that closes on Esc or a mask click, and multiple images wrap
- When importing a DeepSeek export ZIP, `FILE` fragments with `is_image` are extracted from the archive into the local image store and displayed in history; non-image attachments stay as name chips
- The text sent to the model now carries a `【图片】name` hint line (the current model route is text-only and does not read image content)
- Tests: 222 assertions (upload → send → thumbnail → lightbox Esc, and importing an image from a ZIP → thumbnail)

## 1.21.1

### 中文

- 修复官方导出 ZIP 导入后消息错位：之前按 `inserted_at` 排序，而官方数据里回答的时间戳比提问早几毫秒，导致每一对问答被颠倒；现在改为沿 `parent_id` 链从根走到 `current_message_id`
- 修复分支会话的「缺失」：编辑 / 重新生成留下的废弃分支不再混入，只导入当前可见的那条路径（实测那份导出有 1 个分支会话，1058 条消息中取 1056 条有效路径）
- 真实导出复验：30 个会话全部按 user/assistant 正确交替，0 个错位
- 测试：212 条断言（新增「回答时间早于提问仍保持顺序」与「分支只导入当前路径」）

### English

- Fixed misaligned messages after importing the official export ZIP: ordering used to sort by `inserted_at`, but the export stamps an answer a few milliseconds before its question, swapping every pair; ordering now follows the `parent_id` chain from the root to `current_message_id`
- Fixed "missing" turns in branched sessions: abandoned edit/regenerate branches are no longer mixed in — only the visible active path is imported (the real export had one branched session, so 1056 of its 1058 messages form the active path)
- Re-verified against the real export: all 30 conversations alternate user/assistant correctly with zero misalignments
- Tests: 212 assertions (an answer stamped before its question keeps its order, and a branch imports only the active path)

## 1.21.0

### 中文

- 支持导入 **DeepSeek 官方 App 导出的 ZIP**（`deepseek_data-YYYY-MM-DD.zip`）：内置无依赖 ZIP 读取（stored / deflate，ZIP64 明确拒绝），只解压 `chat_sessions/*.json`，不读图片附件
- 片段映射：`REQUEST` / `RESPONSE` / `TEMPLATE_RESPONSE` → 消息正文，`THINK` → 「已思考」折叠块，`FILE` → 附件名标签；保留 `pinned` 与 `inserted_at` / `updated_at`，跳过工具调用与搜索片段
- 失败原因更具体：无法识别 ZIP / 不支持的压缩方式 / 当前环境不支持解压 / ZIP 里没有会话文件
- 用真实导出实测：30 个会话、1058 条消息、30 个带思考、9 个带附件、1 个置顶，全部正确导入且时间戳完整
- 测试：207 条断言（合成 ZIP 导入 + 损坏 ZIP 报错）

### English

- Added importing the **DeepSeek app export ZIP** (`deepseek_data-YYYY-MM-DD.zip`): a dependency-free ZIP reader (stored / deflate; ZIP64 rejected) extracts only `chat_sessions/*.json` and never reads attachment images
- Fragment mapping: `REQUEST` / `RESPONSE` / `TEMPLATE_RESPONSE` become message text, `THINK` becomes the collapsible "Thought" block, `FILE` becomes attachment-name chips; `pinned` and `inserted_at` / `updated_at` are preserved while tool calls and search fragments are skipped
- Clearer failures: unreadable ZIP / unsupported compression / no unzip support / no conversation files
- Verified against a real export: 30 conversations, 1058 messages, 30 with reasoning, 9 with attachments and 1 pinned all imported correctly with complete timestamps
- Tests: 207 assertions (synthetic ZIP import plus a broken-ZIP error message)

## 1.20.0

### 中文

- 胶囊里**所有会增减的按钮**统一走线性动画：侧栏开关与查找按钮改用通用 `.cd-pill-slot` / `.cd-pill-slot-off`，`0.28s linear` 过渡宽度、透明度与间距
- 开启新对话后，查找按钮不再瞬间消失，而是横向收起；点回任意历史会话时再展开
- 收起状态的按钮同时设 `aria-hidden` 与 `tabIndex=-1`，不可聚焦
- 测试：197 条断言（新对话后查找槽位保持挂载、带收起类、重新展开）；样式测试继续校验「过渡规则必须限定在 `.cd-pill` 下」

### English

- Every capsule item that can appear or disappear now animates linearly: the sidebar toggle and the find button share `.cd-pill-slot` / `.cd-pill-slot-off`, a `0.28s linear` transition on width, opacity and spacing
- Starting a new chat no longer removes the find button instantly; it collapses horizontally, and expands again when a conversation with history is opened
- A collapsed slot is both `aria-hidden` and `tabIndex=-1`, so it cannot take focus
- Tests: 197 assertions (after a new chat the find slot stays mounted, carries the collapsed class, and expands again); the stylesheet test still requires the transition to be scoped under `.cd-pill`

## 1.19.0

### 中文

- 侧边栏改为「滑入 / 滑出」：外层新增 `.cd-sider-wrap`，宽度在 `0 ↔ 261px` 之间以 `0.28s linear` 过渡，收起时保持挂载所以能播完动画
- 胶囊里「打开边栏」按钮的折叠与侧栏宽度用同一时长、同一缓动（两条规则由样式测试强制一致），两边同步收缩/展开
- 收起后的侧栏容器加 `aria-hidden="true"` 与 `inert`，不会残留在 Tab 序列里
- 测试：190 条断言（侧栏包裹层开合、与胶囊的同步类名切换、无障碍隐藏）；样式测试校验侧栏与胶囊的过渡时长一致

### English

- The sidebar now slides in and out: a new `.cd-sider-wrap` animates its width between `0` and `261px` with a `0.28s linear` transition and stays mounted while collapsed so the animation can finish
- The capsule's "open sidebar" item collapses with the same duration and easing as the sidebar width (a stylesheet test enforces both), so the two move in sync
- The collapsed wrapper is marked `aria-hidden="true"` and `inert`, so it leaves the tab order
- Tests: 190 assertions (wrapper state, in-sync class toggles, assistive-tech hiding); the stylesheet test checks that sidebar and capsule transitions share one duration

## 1.18.1

### 中文

- 修复：胶囊的横向线性收起动画实际没有生效。`.cd-pill-expand` 单类选择器定义在 `.cd-iconbtn` 之前，后者的 `transition:background-color .2s,color .2s` 同优先级覆盖了宽度过渡，按钮只是瞬间跳到 `width:0`
- 把过渡与收起态规则限定到 `.cd-pill` 下（`.cd-pill .cd-pill-expand` / `.cd-pill .cd-pill-expand-off`），宽度、透明度、间距的 `0.28s linear` 过渡现在真正生效
- 样式测试改为强制「过渡规则必须限定在 `.cd-pill` 下」，防止再次被通用按钮样式覆盖
- 用 headless Edge 实测确认：修复前 `transition-property` 是 `background-color, color`、宽度 38px→0 瞬间完成；修复后是 `width, opacity, margin-right`、`0.28s linear`，胶囊宽度从 118px 平滑过渡到 78px

### English

- Fixed: the capsule's horizontal linear collapse never actually ran. The single-class `.cd-pill-expand` rule came before `.cd-iconbtn`, whose `transition:background-color .2s,color .2s` overrode the width transition at equal specificity, so the button snapped to `width:0`
- Scoped both rules under `.cd-pill` (`.cd-pill .cd-pill-expand` / `.cd-pill .cd-pill-expand-off`); the `0.28s linear` transition on width, opacity and spacing now applies
- The stylesheet test now requires the transition rule to be scoped under `.cd-pill` so a generic button rule cannot silently win again
- Measured in headless Edge: before the fix `transition-property` was `background-color, color` and the width jumped 38px→0; now it is `width, opacity, margin-right` with `0.28s linear`, and the capsule shrinks smoothly from 118px to 78px

## 1.18.0

### 中文

- 右上角胶囊在侧栏展开时保留：查找 / 朗读 / 新对话；只有侧栏收起时才多出「打开边栏」按钮
- 打开侧栏时该按钮以 `0.28s linear` 横向收起（宽度、透明度、间距同时过渡），胶囊整体变窄；关闭侧栏时反向展开
- 标题栏不再单独放查找/朗读按钮，改为给胶囊预留右侧空间（展开 150px / 收起 188px）
- 测试：185 条断言；样式测试新增「存在 linear 宽度过渡与 `width:0` 收起态」的校验

### English

- The top-right capsule now stays when the sidebar is open: find / read-aloud / new chat; the "open sidebar" item only appears while the sidebar is collapsed
- Opening the sidebar collapses that item horizontally with a `0.28s linear` transition (width, opacity and gap together) and the capsule narrows; closing it expands again
- The header no longer carries its own find/read-aloud buttons and instead reserves space for the capsule (150px open / 188px collapsed)
- Tests: 185 assertions; the stylesheet test now checks the linear width transition and the `width:0` collapsed state

## 1.17.2

### 中文

- 收起侧栏后，「查找」按钮并入右上角的浮动胶囊（顺序：边栏 / 查找 / 朗读 / 新对话），不再单独挂在标题栏上；手机端同样受益
- 胶囊加宽后把标题栏的预留右距从 152px 调到 188px，长标题仍然正常省略
- 测试改为断言：收起后查找按钮只出现一次、且位于胶囊内、能打开查找条

### English

- With the sidebar collapsed, the find button now joins the floating capsule (order: sidebar / find / read-aloud / new chat) instead of sitting alone in the header; mobile benefits too
- Widened the capsule and raised the header's reserved right padding from 152px to 188px so long titles still ellipsize correctly
- Tests now assert the find button appears exactly once, inside the capsule, and opens the bar

## 1.17.1

### 中文

- 修复：收起侧边栏后，标题栏里的「查找」按钮会消失。现在只要会话里有消息就保留该按钮（收起状态下的胶囊标题栏同样可用），`Ctrl/Cmd+F` 也一直有效
- 渲染测试新增「收起边栏后查找仍可用」：收起 → 断言侧栏移除、标题变胶囊、查找按钮存在且能打开查找条

### English

- Fixed: collapsing the sidebar removed the find button from the header. It now stays whenever the conversation has messages (including the collapsed pill header), and `Ctrl/Cmd+F` keeps working
- Added a render test for it: collapse → sidebar removed, pill header, find button present and able to open the find bar

## 1.17.0

### 中文

- 上下文面板按来源分段：系统提示 / 对话内容 / 工具调用（本插件无工具，固定 0）；Host 通过 `{type:'context'}` 帧给出估算（CJK 1 字 ≈ 1 token、ASCII 4 字符 ≈ 1 token），只用于分段条与分项行
- 导出带上用量：JSON 保留每条消息的 `usage`（导入时也只接受数值字段），Markdown 在每条回答后追加 `_用量：↑ … · ↓ … · 缓存命中 …%_`
- 新增 `estimateTokens()` 导出（展示用）；Host 测试覆盖估算、JSON 用量保留与 Markdown 用量行
- 测试：173 条断言

### English

- The context panel splits the prompt by origin: system prompt / conversation / tool calls (no tools here, so 0). The Host reports the estimate in a `{type:'context'}` frame (one token per CJK character, one per four ASCII characters); it only feeds the segmented bar and the rows
- Exports carry usage: JSON keeps each message's `usage` (import only accepts numeric fields), and Markdown appends `_用量：↑ … · ↓ … · 缓存命中 …%_` after each answer
- Added an `estimateTokens()` export (display only); Host tests cover the estimator, the JSON usage round-trip and the Markdown usage line
- Tests: 173 assertions

## 1.16.0

### 中文

- 用量明细：点回答下方的用量行展开「本轮用量」面板（未缓存输入 / 缓存读取 / 缓存写入 / 输出（含推理）/ 缓存命中 / 总计）
- 点输入框右侧的上下文圆环展开「上下文用量」面板：百分比、进度条、`~已用 / 窗口`、剩余量与估算说明
- 两个面板支持 Esc 与遮罩关闭，切换会话自动收起；没有数据时不显示入口
- 测试：168 条断言（面板打开、拆分数字、缓存命中、Esc 关闭、上下文面板百分比）

### English

- Usage details: clicking the line under an answer opens "Turn usage" (uncached input / cached input / cache write / output with reasoning / cache hit / total)
- Clicking the context ring opens "Context usage": percentage, bar, `~used / window`, remaining tokens and the estimation note
- Both panels close on Esc or the mask, collapse when switching conversations, and only render when data exists
- Tests: 168 assertions (panel opens, breakdown figures, cache hit, Esc, context percentage)

## 1.15.0

### 中文

- 新增与 DSH 一致的用量展示：每条回答下方一行 `↑ 计费输入 · ↓ 输出`，悬停可看缓存命中与推理 token
- 输入框右侧新增上下文占用圆环（百分比），悬停显示 `约 已用 / 窗口`；数据来自 `usage` 帧与本轮 `model` 帧的 `contextWindow`
- Host 的 `{type:'model'}` 帧与 `/models` 的 `current` 现在都带上 `resolveModelInfo().context.contextWindow`；能力查询按 provider/model 缓存
- 新消息的 usage 会随会话一起保存在 `localStorage`，重新进入仍可见
- 测试：160 条断言（Host 校验窗口透传，渲染校验用量文本、缓存命中与占用百分比）

### English

- Added DSH-style usage: every answer ends with `↑ billed input · ↓ output`, with cache-hit and reasoning tokens in the tooltip
- The composer now shows a context-occupancy ring (percentage); hovering reveals `~used / window`. It is fed by the `usage` frames and this turn's `model` frame
- The Host's `{type:'model'}` frame and `/models`' `current` now carry `resolveModelInfo().context.contextWindow`; capability lookups are cached per provider/model
- Usage is persisted with the conversation in `localStorage`, so it survives a reload
- Tests: 160 assertions (Host checks the window pass-through; render checks the usage text, cache hit and occupancy percent)

## 1.14.1

### 中文

- 放宽 `engines.dsh` 到 `>=0.2.1-rc.2 <0.3.0`：在 0.2.1-rc.2 的 `@deepseek-ai/dsh-llm`、`dsh-agent-default-model`、`dsh-host-webserver` 里核对了 `listProviders` / `listModels` / `resolveModelInfo` / `currentSelection` 与前缀路由注册，之前的 0.2.2-rc.3 下限没有必要
- 在 0.2.1 上安装不再需要版本豁免；README 的「环境要求」写明支持的版本与降级行为

### English

- Widened `engines.dsh` to `>=0.2.1-rc.2 <0.3.0`: 0.2.1-rc.2's `@deepseek-ai/dsh-llm`, `dsh-agent-default-model` and `dsh-host-webserver` all ship `listProviders` / `listModels` / `resolveModelInfo` / `currentSelection` and prefix route registration, so the previous 0.2.2-rc.3 floor was unnecessary
- Installs on 0.2.1 no longer need a version exemption; the Requirements section documents the supported range and the degradation behavior

## 1.14.0

### 中文

- 设置页脚新增「检查更新」：只在你点击时联网查询 GitHub 最新 Release，显示已是最新 / 新版本 vX（再点打开 Release 页）/ 检查失败
- 新增 `GET /chat-replica/update`：6 秒超时，任何失败都降级为 `{ ok: false }`，不抛异常；只回传 tag、版本号与 Release 页地址
- 把可访问性静态审计纳入渲染测试：按钮必须有可读名称，表单控件必须有标签，对话框必须有 `aria-modal` 与名称；隐藏的文件输入补上 `aria-hidden` 与 `tabIndex=-1`
- 测试从 146 条断言增加到 154 条（更新检查 + 六个界面的可访问性审计）

### English

- The settings footer can check for updates: it queries the latest GitHub release only when clicked and reports up-to-date / a new version (click again to open the release) / a failed check
- Added `GET /chat-replica/update` with a 6-second timeout; any failure degrades to `{ ok: false }` instead of throwing, and only the tag, version and release URL are returned
- Static accessibility auditing is now part of the render tests: buttons need accessible names, inputs need labels, dialogs need `aria-modal` and a name; hidden file inputs are marked `aria-hidden` with `tabIndex=-1`
- Tests grew from 146 to 154 assertions (update check plus accessibility audits of six surfaces)

## 1.13.0

### 中文

- 新增模型选择器：输入框下方显示当前模型，菜单按 provider 分组列出可用模型，并可切回「跟随默认」
- 选择存 `deepseek-chat-ui.model.v1` 并随每次请求发送；Host 用 `resolveModelInfo()` 校验，不认识的模型回退默认，并在流开头回一帧实际使用的模型
- 新增 `GET /chat-replica/models`：只列出目录可读的 provider，附带当前默认选择
- Host 测试覆盖目录、跳过坏目录与选择回退；渲染测试覆盖分组、切换与持久化（146 条断言）

### English

- Added a model picker: the composer shows the current model, the menu groups models by provider, and "Use default" goes back to the profile selection
- The choice lives in `deepseek-chat-ui.model.v1` and is sent with every request; the Host validates it with `resolveModelInfo()`, falls back to the default for unknown models, and reports the actual model in the first stream frame
- Added `GET /chat-replica/models`, which lists only providers with a readable catalog plus the current default
- Host tests cover the catalog, skipped providers and selection fallback; render tests cover grouping, switching and persistence (146 assertions)

## 1.12.0

### 中文

- 新增会话内查找：`Ctrl/Cmd+F` 打开查找条，命中词以琥珀色高亮，当前命中为实色并给气泡描边
- 计数按消息计（如 `1/2`），回车 / Shift+回车或上下按钮跳转，Esc 关闭；切换会话时自动收起
- Markdown 渲染树会在查找时逐节点包 `<mark class="cd-mark">`，代码块内同样命中
- 中英 README 增加查找截图；渲染测试覆盖打开、计数、高亮、跳转与关闭

### English

- Added in-conversation find: Ctrl/Cmd+F opens a find bar, matches are highlighted in amber, the current match is solid with a bubble outline
- The counter counts messages (`1/2`); Enter / Shift+Enter or the arrows jump, Esc closes, switching conversations hides it
- The Markdown tree wraps matches in `<mark class="cd-mark">` node by node, including inside code blocks
- Both READMEs show the new screenshot; render tests cover opening, counting, highlighting, jumping and closing

## 1.11.0

### 中文

- 新增 Markdown 导出：单条会话可写成 `.md` 阅读稿（标题、时间、用户 / 助手分段，含附件名），存到「导出位置」
- 会话菜单的导出拆成「导出 JSON」（备份 / 可再导入）与「导出 Markdown」两项
- Host 的 `/chat-replica/export` 接受 `format: 'markdown'`，文件名改用 `.md`；Host 端到端测试校验标题、分段与正文
- 说明：批量导出与导入仍只支持 JSON

### English

- Added Markdown export: a single conversation becomes a `.md` reading copy (title, time, user / assistant sections, attachment names) in the export folder
- The conversation menu now separates "Export JSON" (backup / re-importable) from "Export Markdown"
- The Host `/chat-replica/export` route accepts `format: 'markdown'` and writes a `.md` file; the end-to-end Host test checks the title, sections and body
- Note: bulk export and import still use JSON only

## 1.10.2

### 中文

- 删除确认弹窗补一行小字：`8 秒内可在提示条点「撤销」；超过 8 秒就会永久删除。`，标题保持原样
- 中英 README 的删除确认规格同步更新；渲染测试校验这行说明文案

### English

- The delete confirmation now carries a note: "You can undo within 8 seconds from the toast; after that it is permanent.", while the headline stays unchanged
- Both READMEs describe the updated confirmation, and a render test asserts the note

## 1.10.1

### 中文

- 新增 `docs/PERF.md`：长列表窗口化评估，含 200 / 1,000 / 3,000 条的 Edge 布局实测、无头 React 重渲染数据、阈值建议与风险清单
- 元数据测试新增 `docs/PERF.md` 存在性校验

### English

- Added `docs/PERF.md`: a long-list windowing evaluation with Edge layout measurements at 200 / 1,000 / 3,000 rows, headless React re-render data, thresholds and risks
- The metadata test now verifies that `docs/PERF.md` exists

## 1.10.0

### 中文

- 设置面板底部显示版本与仓库链接（`vX.Y.Z · GitHub`），GitHub 在新标签打开
- 版本号常量 `PLUGIN_VERSION` 与 `package.json` 的 `version` 对齐，元数据测试会在两者不一致时失败

### English

- The settings panel footer now shows the version and a repository link (`vX.Y.Z · GitHub`), with GitHub opening in a new tab
- The `PLUGIN_VERSION` constant is checked against `package.json`'s `version` by the metadata test

## 1.9.0

### 中文

- 设置面板「通用设置」新增字体大小：小 / 标准 / 大三档（14 / 16 / 18 px），存 `deepseek-chat-ui.font.v1`，切换即时生效
- 消息正文（气泡与 Markdown）和输入框统一由 CSS 变量 `--cd-text-size` 驱动，行高、标题与行内代码随档位同步缩放

### English

- Added Text size under Settings → General: Small / Standard / Large (14 / 16 / 18 px), stored in `deepseek-chat-ui.font.v1` and applied immediately
- Message text (bubbles and Markdown) and the composer are now driven by the `--cd-text-size` CSS variable, with line height, headings and inline code scaling along

## 1.8.1

### 中文

- README 预览新增「编辑消息」弹窗与「分叉」后新会话的两张截图（深色主题），中英文档同步引用

### English

- The README preview now shows the "Edit message" dialog and the conversation created by Fork (both dark theme), referenced from the Chinese and English documents

## 1.8.0

### 中文

- 新增消息编辑：用户消息的操作行可「编辑」并重新生成，保存后截断到该条、丢弃之后的内容；`Ctrl/Cmd+Enter` 保存，`Esc` 取消
- 编辑对话框有焦点陷阱与关闭后焦点还原，空内容不可提交
- 与「分叉」一起构成完整的分支工作流：想保留原答案就分叉，想改问题就编辑重答

### English

- Added message editing: a user message's action row can edit and re-answer; saving truncates to that message and discards what follows, with `Ctrl/Cmd+Enter` to save and `Esc` to cancel
- The edit dialog traps focus, restores it on close, and refuses empty content
- Together with Fork this completes the branching workflow: fork to keep the old answer, edit to ask differently

## 1.7.0

### 中文

- 新增「分叉」：任意一条回答的操作行可把会话复制到该回答为止，生成新会话（标题带「· 分叉」），便于换个方向继续；分叉不继承置顶
- 会话行启用 `content-visibility:auto`，长列表只渲染视口附近的行，滚动更轻
- 消息操作行新增分叉按钮（复制 / 朗读旁），键盘可聚焦

### English

- Added Fork: the action row of any answer copies the conversation up to that answer into a new conversation titled "· fork", so you can continue in another direction; pin state is not inherited
- Conversation rows use `content-visibility:auto`, so long lists only render what is near the viewport
- The message action row gains a fork button next to copy / read-aloud, and it is keyboard focusable

## 1.6.0

### 中文

- 导出文件夹浏览器的快捷目录改由 Host 提供（新路由 `/chat-replica/paths`）：桌面显示 Downloads / Documents / 主目录，Android 才显示 `/sdcard`，不再写死 Android 路径
- 导出文件名追加毫秒，连续导出不会互相覆盖
- 会话搜索支持回车打开第一条命中

### English

- The export-folder browser now takes its shortcuts from the Host (new `/chat-replica/paths` route): Downloads / Documents / Home on desktop, `/sdcard` only on Android, instead of hard-coded Android paths
- Export file names include milliseconds, so back-to-back exports never overwrite each other
- Pressing Enter in the conversation search opens the first match

## 1.5.2

### 中文

- 修复导出文件丢字段：Host 的导出清洗现在保留 `pinnedAt` 与每条消息的 `at`，置顶状态和时间戳在导出 / 导入后不再丢失
- Host 新增端到端测试：把单条会话经真实路由写进临时目录，并校验 `pinnedAt` / `at` 保真

### English

- Fixed lost fields in exported files: the Host sanitizer now keeps `pinnedAt` and each message's `at`, so pin state and timestamps survive export and import
- Added an end-to-end Host test that exports one conversation through the real route into a temporary folder and checks both fields

## 1.5.1

### 中文

- 修复导出在 Windows 上总是失败：Host 现在接受 Windows 绝对路径（`C:\...`），并且只使用真实存在的目录；回退顺序改为「请求目录 → Android `/sdcard/Download`（存在时）→ 用户 Downloads / Download / Documents（自动创建）」
- 「导出位置」默认值改成「默认（系统下载目录）」，不再显示 Android 专用路径
- 新增 Host 侧单测覆盖目录解析；`npm test` 现在跑 4 个套件

### English

- Fixed exports always failing on Windows: the Host now accepts Windows absolute paths (`C:\...`) and only uses directories that exist; fallbacks are the requested folder → Android `/sdcard/Download` (when present) → the user's `Downloads` / `Download` / `Documents` (created on demand)
- The default export folder is now "Default (system Downloads)" instead of an Android-only path
- Added a Host-side test for the directory resolution; `npm test` now runs four suites

## 1.5.0

### 中文

- 删除可撤销：确认后提示条保留 **8 秒** 并提供「撤销」，恢复会话、草稿和当时打开的会话
- 撤销快照只保留最近一次：超时或期间再次删除其他会话，之前的就永久删除
- 撤销按钮可通过键盘访问，提示条使用 `role="status"` 播报

### English

- Deletion is undoable: after confirming, the toast stays for **8 seconds** with an "Undo" action that restores the conversations, their drafts and the one that was open
- Only the latest deletion keeps an undo snapshot; after 8 seconds, or once another deletion happens, it is permanent
- The undo action is keyboard reachable and the toast is announced through `role="status"`

## 1.4.0

### 中文

- 消息显示本地时间（`HH:MM`），与复制 / 朗读按钮一起出现，导入导出也保留时间戳
- 会话菜单新增「导出」：把单条会话写成 JSON 存到「导出位置」
- README 增加架构图（浏览器 / Host 两侧与数据流），并更新截图（菜单包含导出项）

### English

- Messages show their local time (`HH:MM`) next to the copy / read-aloud actions, and timestamps survive import and export
- The conversation menu gains "Export", which writes just that conversation as JSON into the export folder
- Added an architecture diagram (browser and host halves with the data flow) and refreshed the screenshots to include the export row

## 1.3.0

### 中文

- 导入去重：标题、更新时间、消息数与首条消息相同即视为重复，导入结果会显示「跳过 N 个重复」
- 本地存储写满时给一次可见提示（`本地存储已满，最近的改动可能没有保存`），不再静默失败
- 面板级错误边界：渲染异常时只显示兜底页并提供「重试」，不再整页白屏

### English

- Import de-duplication: identical title, update time, message count and first message count as a duplicate, and the result reports "skipped N duplicates"
- A full localStorage now surfaces a visible toast instead of failing silently
- Panel-level error boundary: a render failure shows a fallback with "Retry" instead of blanking the page

## 1.2.0

### 中文

- 多选增强：支持全选 / 取消全选（作用于当前筛选结果）、批量导出选中会话，Esc 直接退出多选
- 键盘可达性：菜单打开即聚焦第一项，方向键 / Home / End 在四项间移动；行上 F2 重命名、Delete 删除
- 对话框把 Tab / Shift+Tab 限制在框内，关闭后焦点回到原来的控件
- 选中数量的变化通过 `aria-live` 播报

### English

- Multi-select gains select-all / clear-all (scoped to the current filter), bulk export of the selected conversations, and Escape to leave
- Keyboard support: opening the menu focuses its first row, Arrow keys / Home / End move between rows, F2 renames and Delete deletes from a focused conversation
- Dialogs trap Tab / Shift+Tab inside themselves and restore focus to the previous control on close
- The selection count is announced through `aria-live`

## 1.1.0

### 中文

- 新增会话搜索：按标题与消息全文过滤，命中为空时提示「没有匹配的对话」，Esc 或清除按钮恢复全部
- 草稿按会话隔离：切换对话不再把半句话带过去，切走面板再回来草稿仍在（`deepseek-chat-ui.drafts.v1`）
- 删除会话或「删除所有对话」时同步清理对应草稿
- README 截图更新，补上搜索入口

### English

- Added conversation search: filters titles and message bodies, shows "No matching conversations" when nothing hits, and Esc or the clear button restores the full list
- Drafts are now stored per conversation: switching conversations no longer carries text over, and a draft survives leaving the panel (`deepseek-chat-ui.drafts.v1`)
- Deleting a conversation (or all conversations) removes its draft too
- Refreshed the README screenshots to show the search field

## 1.0.1

### 中文

- 新增英文 README（`README.en.md`），与中文版互相链接
- 新增 DSH 插件详情页：`docs/DETAIL.md`、`docs/DETAIL.zh.md` 与自绘预览图 `docs/preview.svg`
- 通过 `engines.dsh` 声明兼容的 DSH 版本（`>=0.2.2-rc.3 <0.3.0`），不兼容时安装会被拦下
- 测试进入仓库：`npm test` 覆盖渲染回归、样式类完整性与包元数据
- 新增 GitHub Actions：push / PR 跑检查；打 `v*` tag 自动构建安装包并创建 Release

### English

- Added an English README (`README.en.md`), cross-linked with the Chinese one
- Added a DSH plugin detail page (`docs/DETAIL.md`, `docs/DETAIL.zh.md`) with a hand-drawn `docs/preview.svg`
- Declared the compatible DSH range through `engines.dsh` (`>=0.2.2-rc.3 <0.3.0`), so incompatible installs are refused
- Tests now live in the repo: `npm test` covers render regressions, stylesheet integrity and package metadata
- Added GitHub Actions: checks on push / pull request, automatic bundle build and Release on `v*` tags

## 1.0.0

### 中文

- 首个版本：会话列表菜单（重命名 / 置顶 / 多选 / 二次确认删除）、流式对话、智能搜索、语音输入、朗读、导入导出、主题与语言设置

### English

- First release: conversation list menu (rename / pin / multi-select / confirmed delete), streaming chat, smart search, voice input, read-aloud, import & export, theme and language settings
