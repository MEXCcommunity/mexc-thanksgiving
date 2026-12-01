# MEXC 感恩节互动站：当前功能与数据契约

本规格说明包含真实后端的版本。`CAMPAIGN_SPEC.md` 记录更早的浏览器本地原型；与当前版本不一致之处以本文和现有源码为准。本文不代表已完成某次线上部署验证。

## 1. 参与体验与范围

活动提供两条平行入口：领取 MEXC 产品团队感谢信，或直接进入感恩海洋。海洋入口不要求先领信、填昵称或选产品。

团队感谢信仅支持六个当前产品：

| ID | English | 中文 |
| --- | --- | --- |
| `futures` | Futures | 合约 |
| `spot` | Spot | 现货 |
| `earn` | Earn | 理财 |
| `vvip` | VVIP | VVIP |
| `ai` | MEXC AI | AI |
| `referral` | Referral | 人人代理 |

用户输入昵称并选择产品后，前台请求服务端保存该产品、语言、昵称和当时的完整团队信件。感谢信正文采用用户提供的《感恩节团队感谢内容.docx》中文列与英文 Edited version 列，六产品共十二封，文案版本为 `2026-11-23-team-v1`。页面可预览第一人称 X 分享文案、下载图片或复制个性化链接。退役产品不再作为可恢复选项。

新漂流瓶支持完整留言、可选公开发送昵称和收件昵称或关键词。明确同意后提交到服务端；新记录一律先进入 `pending`。页面区分提交中、成功待审核、失败重试、公开记录、不存在或尚未公开等状态。只有 `published` 记录能被其他用户搜索、随机抽取或通过记录链接查看。发送/收件昵称不是经过验证的账号，也不是私信地址。

## 2. 运行结构与迁移

| 层 | 源码或配置 | 职责 |
| --- | --- | --- |
| 公开前台 | `web/` | 双语页面、流程状态、表单、分享、图片导出和同源 API 请求 |
| 管理后台 | `admin/` | 所有者总览、六张数据表、完整详情、筛选、CSV 和漂流瓶审核 |
| 服务 | `worker/index.js` | Worker ESM，请求验证、会话、授权、数据库访问和导出 |
| 存储 | D1 绑定 `DB` | 持久化新记录；不依赖访客浏览器同步全局数据 |
| 迁移 | `drizzle/0000_backend.sql`、`drizzle/meta/` | 建立表、索引和迁移版本，由部署流程应用 |
| 构建 | `scripts/build-backend.mjs` | 从前台、后台及服务源码生成 `dist/` 部署包与资源映射 |
| 本机预览 | `scripts/preview-backend.mjs` | 仅回环地址的 HTTP 服务和独立 SQLite 数据库 |

`dist/` 为生成结果；功能修改应发生在源码，再执行构建。服务请求不创建或迁移表。本机 SQLite 迁移与线上 D1 迁移独立，本机数据不上传到活动库。

## 3. 五张业务数据表及完整表单

后台表单与导出采用服务端白名单列，展示和导出全部业务字段。管理员可展开一行查看完整值；预览列勾选只控制界面显示，不缩减详情或 CSV。

| 后台数据集 | 实体表 | 业务字段 |
| --- | --- | --- |
| `participants` 参与记录 | `participants` | `id`、`locale`、`created_at`、`last_seen_at`、`engaged_at` |
| `letters` 团队感谢信 | `letter_receipts` | `id`、`participant_id`、`product_id`、`nickname`、`locale`、`copy_version`、`headline`、`body_json`、`team`、`created_at` |
| `bottles` 漂流瓶 | `bottles` | `id`、`participant_id`、`text`、`sender`、`recipient`、`locale`、`consent_version`、`consented_at`、`status`、`created_at`、`updated_at`、`published_at` |
| `events` 互动事件 | `events` | `id`、`participant_id`、`type`、`entity_id`、`product_id`、`locale`、`created_at` |
| `audit` 管理日志 | `admin_audit` | `id`、`actor_id`、`actor_email`、`action`、`dataset`、`record_id`、`details_json`、`created_at` |

`body_json` 保留完整信件段落；`details_json` 保留完整操作说明。后台不只保存表格摘要。感谢信保存服务端选取的文案快照与版本，后续改文案不会改写历史领取内容。

`participants.session_hash` 是内部会话凭证哈希，不属于业务表单，也不会进入 CSV。业务模型不采集或导出原始 IP 和完整 User-Agent。内部 `rate_limits` 表用于写入限流，不作为第六张业务数据表开放。

## 4. 匿名会话、写入及校验

`POST /api/session` 创建或恢复匿名参与记录，设置 `mexc_campaign_session` Cookie。Cookie 为 HttpOnly、SameSite=Lax，在 HTTPS 使用 Secure；值为随机会话秘密，数据库仅保存其哈希。前台没有管理员密码或管理凭证。

所有写入按 Cookie 查得的参与记录归属处理，不接受请求正文伪装的 `participant_id`。新信件、漂流瓶及事件使用 UUID 作为幂等编号：合法重试不会重复生成同一条记录；已被其他会话使用的编号不能接管，同编号不同内容会被拒绝。

昵称和可选公开别名按前台可见字符规则限制在 24 个字符，漂流瓶正文为 10–280 个可见字符。服务端独立校验类型、长度、产品、语言、UUID 和必要字段。漂流瓶还必须带 `consent: true` 及当前同意版本 `2026-11-23-v1`；不满足时不入库。

写入接口要求 JSON、最多 16 KiB 正文，拒绝不匹配的 Origin 或明确的跨站请求。会话写入按分钟限流；当前上限为每会话每分钟 60 次。服务端错误返回 `{ "error": { "code": "…", "message": "…" } }`，前台保留可重试输入并显示明确状态。

## 5. 公开接口

| 方法与路径 | 输入或输出要点 |
| --- | --- |
| `POST /api/session` | `{locale?}`；返回 `{participantId}` 并设置匿名会话 Cookie |
| `GET /api/stats` | 返回 `{participants,submittedBottles,publishedBottles,opened}` |
| `POST /api/letters` | `{id,product,nickname,locale}`；服务端选定完整文案，返回 `{id,createdAt}` |
| `POST /api/bottles` | `{id,text,sender?,recipient?,locale,consent:true,consentVersion}`；返回待审核的 `{bottle}` |
| `GET /api/bottles/:id` | 已公开记录，或原提交会话自己的非公开记录；其他情况返回 `NOT_PUBLISHED` |
| `GET /api/bottles?q=&page=&limit=` | 仅检索已公开记录，返回 `{bottles,total,page,limit}` |
| `GET /api/bottles/random?exclude=` | 仅从已公开池随机抽取，返回 `{bottle}`，无可用记录时为 `null` |
| `POST /api/events` | `{id,type,entityId?,productId?,locale}`；返回 `{ok:true}` |
| `GET /api/auth/status` | 仅返回平台身份是否存在的布尔值，不公开身份或后台权限 |

事件类型为 `ocean_enter`、`bottle_open`、`letter_share_click`、`bottle_share_click`、`campaign_share_click`、`letter_download`、`letter_link_copy`、`bottle_link_copy`、`bottle_search`。

漂流瓶事件必须关联服务端存在且当前会话可访问的记录。感谢信事件如提供 `entityId`，必须属于当前会话，产品以该信件记录为准；旧分享信没有领取记录 ID 时，可使用有效的 `productId` 记录分享/下载/复制交互，不能借此生成领取记录或改写信件快照。

## 6. 独立密码后台与权限

后台入口为 `/admin`。默认 `ADMIN_AUTH_MODE=password`；页面显示独立密码登录，公众无需登录即可参与活动。服务端仅使用 `ADMIN_PASSWORD_HASH` 校验密码，`ADMIN_SESSION_SECRET` 签名管理会话，实际密码和服务器密钥不写入公开源码。

- 密码验证格式为 `pbkdf2_sha256$100000$<32hex salt>$<64hex digest>`，使用 PBKDF2 SHA-256，盐为十六进制解码后的16字节。
- 登录成功设置 `mexc_admin_session` Cookie，HttpOnly、SameSite=Strict，HTTPS 下 Secure，有效8小时。
- 签名会话包含随机值、到期时间及密码版本；改密使旧会话失效。缺少有效配置时默认拒绝访问。
- 登录尝试按服务端来源哈希做15分钟5次限流，限流记录保存在内部表，不存储原始IP。
- 所有业务数据、详情、导出、审核接口均在服务端验证管理会话；浏览器显示界面不构成权限。
- `/api/admin/login` 使用 POST JSON `{password}`；`/api/admin/logout` 使用 POST 清除当前浏览器管理 Cookie。
- 可选兼容模式仅在显式设置 `ADMIN_AUTH_MODE=chatgpt` 时启用，继续要求平台可信身份、`ADMIN_EMAILS` 和 `ADMIN_AUTH_READY=true`。密码模式不会把任意平台身份头当作管理员认证。

| 后台接口 | 能力 |
| --- | --- |
| `GET /api/admin/me` | 当前授权管理者与授权状态 |
| `GET /api/admin/summary` | 站点 PV/UV（traffic）、参与、领信、投稿、事件、待审核、已公开、打开、分享点击总览及分布 |
| `GET /api/admin/rows` | 六个数据集的完整列元数据、分页行和总数 |
| `GET /api/admin/export` | 同一筛选下全部记录和全部业务列的 CSV |
| `POST /api/admin/bottles/:id/status` | 更新审核状态并保存审核备注与操作日志 |

`rows` 和 `export` 支持 `dataset`、`q`、`product`、`status`、`from`、`to`、`participant_id`。`rows` 另支持 `page` 和 `limit`。产品/状态/参与记录筛选仅在该表具备对应字段时应用；参与记录表中的 `participant_id` 映射到该表 `id`。全文搜索包含完整信件 `body_json` 与操作日志 `details_json`。

日期筛选按北京时间解释，包含所选结束日整天。筛选值采用参数绑定，数据表和列采用白名单。

## 7. CSV、审核及公开范围

CSV 使用与列表相同的筛选，但忽略页面大小与当前页，导出全部匹配记录及全部业务列。服务按稳定的时间加 ID 顺序分块读取，跨 500 行边界仍保留完整结果，避免相同时间记录丢失或重复。导出包含中文表头、UTF-8 BOM、正确的逗号/引号/换行转义，并保护可能触发表格公式的文本。

管理员可以将 `pending` 或其他状态的漂流瓶设为：

| 状态 | 公共池行为 |
| --- | --- |
| `published` 已公开 | 可搜索、随机发现及供其他访客通过 ID 链接查看 |
| `hidden` 已隐藏 | 从公共池移除；公开链接不可绕过隐藏状态 |
| `rejected` 已拒绝 | 不进入公共池 |

原提交会话可查看自己的非公开记录和状态，其他访客不能读取。审核备注最多 1000 字符；状态更新与记录管理员、原状态、新状态及备注的审计写入在同一数据库批次完成。当前没有永久删除、批量删除或后台编辑用户正文接口。

## 8. 旧本机数据与链接兼容

共享服务只接收上线后的新版前台新记录。旧 `localStorage` 中的投稿、统计、草稿、样例及曾打开的分享数据不会自动上传；旧同意说明不能代替新版服务端存储及审核同意。

新服务端漂流瓶链接为 `#bottleId=<id>`，读取时执行公开/归属检查。对外分享待审核链接不表示记录已经公开，页面需说明审核后其他人才可查看。

旧 `#bottle=1&data=<encoded JSON>` 链接继续作为本地分享内容兼容打开，并标注其来源；它不会自动变成共享数据库记录或公开搜索结果。本地样例和旧消息可保留在体验中，但与服务端来源区分。重置本地草稿只影响浏览器状态，不删除服务端记录。

## 9. 统计与 X 分享的解释

| 指标 | 准确口径 |
| --- | --- |
| 参与记录数 `participants` | `engaged_at` 非空的匿名会话记录数。领取团队信、提交服务端新漂流瓶或打开服务端漂流瓶可设置首次参与。访问、进入海洋和搜索本身不计入。跨浏览器、跨设备或清除 Cookie 会产生新记录，因此不是唯一自然人数。 |
| 感谢信领取数 `letters` | 已保存的完整信件快照数量；不把旧分享信上的一次分享点击算作领取。 |
| 投稿总数 `submittedBottles` / `bottles` | 全部服务端新漂流瓶，包含待审核、已公开、已隐藏及已拒绝。 |
| 已公开数 `publishedBottles` / `published` | 当前状态为 `published` 的记录数，可随审核和隐藏改变。 |
| 打开次数 `opened` | 已接受的 `bottle_open` 事件数量；重复打开可重复计数。前台只对实际服务端公开漂流瓶记录打开，不把样例或旧本地内容算入共享统计。 |
| 分享点击 `shareClicks` | `letter_share_click`、`bottle_share_click`、`campaign_share_click` 事件总和。只能证明活动记录到分享入口点击。 |
| 下载/复制 | 独立交互事件，不等于发布，也不并入 X 分享点击。 |

参与表同时包含尚未参与的访问会话，其总行数可能高于总览的参与记录数。匿名参与与事件只用于活动内部分析，不等同于经过 X 验证的转化数据。

X 分享打开可编辑的 composer，不自动发送。用户可以取消、修改文案或不发布；本项目不使用 X 发布回执验证。因此后台不能把点击标记成「已发布」、成功帖子数、曝光或触达。下载卡片需用户自行附加到帖子。

## 10. 验证与交付边界

隔离本机后端检查已通过 11 项，覆盖 Cookie 会话、六产品服务端快照、幂等与会话归属、同意和字段校验、审核前隐私、审核及日志、事件与统计口径、所有者权限、来源/正文/限流保护、完整筛选与字段、CSV 中文/引号/换行/公式保护，以及超过分页和 500 行分块边界的完整导出。

这些测试不向真实公开池投稿，不发布 X 帖子，模拟的是平台已经注入可信身份后的应用行为。实际发布还需单独验证线上 D1 迁移、平台身份剥离/注入、所有者登录、非所有者拒绝、前台与后台联调、移动端和社交预览。测试通过不应被表述为已完成某次上线。

## 站点访问统计补丁（2026-12-01）

新增 `drizzle/0001_page_views.sql` 与 schemaVersion 2；原迁移保持不变。`page_views` 字段为 `id`、`visitor_hash`、`path`、`created_at`，按访问时间和匿名浏览器标识建立索引。访问记录与参与、事件独立，不自动创建参与者或互动。

服务器仅记录成功公开 HTML `GET /` 与 `GET /index.html`，路径统一存 `/`；不保存查询参数、片段、IP、User-Agent 或 Referer。使用独立 `mexc_analytics_visitor` 随机 Cookie，HttpOnly、SameSite=Lax、HTTPS Secure、有效 1 年；库中仅存该随机值的 SHA-256 摘要。它不构成后台或参与者授权。

排除后台/API/静态资源、HEAD、404/405、可识别的机器人和预取请求。未识别的机器人与人工刷新可能计入，所以 PV 不等于真人数量。存储失败不会阻断公开页面，记录任务进入 Worker waitUntil，错误仅记通用信息。

`/api/admin/summary` 保留原 fields，新增 `traffic: {totals:{pv,uv}, today:{pv,uv}, last7Days:{pv,uv}, daily:[{date,pv,uv}], firstRecordedAt, timeZone:"Asia/Shanghai"}`。daily 按北京时间补齐今天及前 6 日，升序；期间 UV 为整个期间去重，不能直接相加每日 UV。读取失败显示错误，不将失败伪装成零。

`dataset=traffic` 接入现有受保护的 rows/export，支持 q/from/to、完整字段与 CSV。公开 `/api/stats` 合同不增加任何访问字段。后台总览不受明细筛选影响。所有历史访问均不推算、不回填。
