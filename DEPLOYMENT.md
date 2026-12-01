# GitHub 与完整后台部署说明

本项目同时包含公开页面、Worker 服务和 D1 数据库。GitHub 仓库保存源码；完整活动需要把服务端部署到支持 Worker 与 D1 的环境。GitHub Pages 提供静态站点托管，无法单独运行本项目的管理登录、数据库和 API。[GitHub Pages 官方说明](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)

## 选择交付包

| 包或文件 | 用途 | 是否适合公开 GitHub |
| --- | --- | --- |
| 完整 GitHub 源码 ZIP | 页面、后端、编译 Worker、数据库迁移、六张 CSV 空表模板、团队文案 JSON、配置示例与手册 | 是 |
| 私人后台凭据 | 登录密码、对应哈希、会话签名密钥 | 否 |
| 数据表 CSV 模板 | 业务字段表头，不含用户记录 | 是 |
| 实际业务数据导出、SQLite 或 D1 备份 | 参与者投稿和活动记录 | 否 |

本次只把适合公开的项目文件封装进源码 ZIP，后台密码和服务器配置通过独立的私人配置包提供。解压 GitHub 源码包，把其项目目录内容上传到自己的仓库。`.gitignore` 已排除实际环境文件、`.local/`、本机数据库和生成的检查数据。公开包不携带当前 Sites 项目绑定，也不携带能登录后台的凭据。

## 必需设置

| 名称 | 类型 | 作用 |
| --- | --- | --- |
| `DB` | D1 数据库绑定 | 保存参与记录、感谢信快照、漂流瓶、互动和管理日志 |
| `ADMIN_AUTH_MODE` | 普通环境变量 | 当前使用 `password`，启用独立后台密码 |
| `ADMIN_PASSWORD_HASH` | Secret | 后台密码的 PBKDF2 哈希，由凭据脚本生成 |
| `ADMIN_SESSION_SECRET` | Secret | 管理会话签名密钥，由凭据脚本随机生成 |

后台默认使用一套管理密码，不需要用户名。该密码与 ChatGPT 密码分开，也不依赖 GitHub 仓库访问权限。管理会话最长 8 小时，通过 HttpOnly Cookie 保存；HTTPS 使用 Secure，跨站规则为 SameSite=Strict。登录尝试按来源散列限流，15 分钟内最多尝试 5 次。源码公开后，管理数据接口仍需有效管理会话。

实际值只配置在托管平台的 Secret 中。`wrangler.jsonc` 和 `.dev.vars.example` 保留变量名称及模板，不填写实际密钥。[Cloudflare Secret 设置](https://developers.cloudflare.com/workers/configuration/secrets/)

## 独立部署到 Cloudflare Workers

需要 Node.js 24、npm 和自己的 Cloudflare 账户。以下命令均在项目根目录执行。

### 安装并登录

```sh
npm install
npm run cloudflare:login
```

`cloudflare:login` 会打开 Cloudflare 登录。源码包不包含 Cloudflare API Token，也不替代部署者的账户权限。

### 建立数据库

```sh
npm run cloudflare:create-db
```

该命令建立名为 `mexc-thanksgiving` 的 D1 数据库。把命令返回的数据库 ID 填入 `wrangler.jsonc` 的 `d1_databases[0].database_id`，替换 `REPLACE_WITH_YOUR_D1_DATABASE_ID`。保留绑定名 `DB` 与 `migrations_dir: "drizzle"`。[D1 绑定配置](https://developers.cloudflare.com/workers/wrangler/configuration/)

```sh
npm run cloudflare:migrate
```

该脚本对配置的远程数据库应用尚未执行的 SQL 迁移。首次执行会建立业务表及索引，不会导入本机测试投稿。后续结构变更应新增迁移文件，保持已经应用的迁移不变。[D1 迁移命令](https://developers.cloudflare.com/d1/wrangler-commands/)

### 生成一套管理凭据

```sh
npm run admin:credentials
```

脚本创建以下本机私有文件：

- `.local/private-admin/admin-credentials.txt`：管理者使用的登录密码。
- `.local/private-admin/admin-secrets.json`：与密码匹配的后台哈希、会话密钥和认证模式。

如果已存在一套凭据，脚本会停止，避免覆盖正在使用的密码。正式交付已经提供凭据时，可以继续使用那套配置，无需再次生成。

### 发布服务与设置 Secret

```sh
npm run cloudflare:deploy
```

该脚本先构建，再将 `dist/server/index.js` 发布到 `wrangler.jsonc` 指定的 Worker。缺少后台 Secret 时，后台保持不可登录，公开活动页面可以继续提供内容。

依次执行以下命令，在交互输入中粘贴 `admin-secrets.json` 对应键的值：

```sh
npx wrangler@4 secret put ADMIN_PASSWORD_HASH
npx wrangler@4 secret put ADMIN_SESSION_SECRET
```

哈希和会话密钥必须来自同一套交付凭据。`ADMIN_AUTH_MODE=password` 已在 `wrangler.jsonc` 的 `vars` 中设置，不再以同名 Secret 重复上传。`secret put` 会更新并部署 Worker；后续普通代码部署会保留已设置的 Secret。[Cloudflare Secret 命令与部署行为](https://developers.cloudflare.com/workers/configuration/secrets/)

### 完成访问核对

使用部署返回的实际网址打开活动首页和 `/admin`。后台输入 `admin-credentials.txt` 中的密码即可登录，无需 ChatGPT 登录。

核对 `/api/health` 返回存储就绪、未登录无法读取管理数据、登录后能看到六张数据表。用隔离的预览环境检查投稿、审核、跨设备搜索与完整 CSV 导出；正式公开池只保留真实活动记录。

替换为自己的域名后，更新 `web/index.html` 的 `og:url`、`og:image` 和 `twitter:image`，再部署。页面生成的个人链接使用当前站点地址，社交预览图使用页面中配置的绝对地址。

## 本地预览

快速预览页面及本机 SQLite API：

```sh
npm run build
npm run preview
```

默认地址为 `http://127.0.0.1:5173`，数据库位于 `.local/backend.sqlite`。本机数据和正式 D1 独立。先运行 `npm run admin:credentials` 后，预览脚本会自动读取 `.local/private-admin/admin-secrets.json`，打开 `/admin` 并输入生成的密码登录。已有一套私有凭据时保留该文件即可；预览不会自动登录管理员。

使用 Wrangler 的本机 Worker 与 D1 预览时，复制 `.dev.vars.example` 为未跟踪的 `.dev.vars`，填入自己生成的哈希和会话密钥。Wrangler 从该文件读取本机 Secret，内容不上传到生产。[Wrangler 本机 Secret](https://developers.cloudflare.com/workers/wrangler/environments/)

```sh
npx wrangler@4 d1 migrations apply DB --local
npm run cloudflare:dev
```

本机 Wrangler 的数据库与 Node 预览的 `.local/backend.sqlite` 也是独立的。两种预览方式选其一即可；首次使用对应预览时需建立其本机数据库。

## 当前 Sites 托管

Sites 版本使用 `.openai/hosting.json` 的项目 ID 和 D1 绑定 `DB`。平台托管的运行环境需要同样设置 `ADMIN_AUTH_MODE=password`、`ADMIN_PASSWORD_HASH`、`ADMIN_SESSION_SECRET`，然后发布对应保存版本使设置生效。

当前 Sites 数据库继续保留已有活动数据。解压源码、构建或重新部署不会把本机 SQLite 自动同步到该数据库，也不会自动搬迁到新建的 Cloudflare D1。迁移托管平台时，业务数据备份和导入是独立操作。

独立的 GitHub 源码包不需要旧 Sites 项目身份。若今后在新的 Sites 项目部署，应使用新项目返回的配置；若继续维护当前站点，应保留该站点实际返回的项目身份。

## 更换密码与退出登录

为更换密码，先把现有 `.local/private-admin/` 文件夹移动到自己的私有备份位置，再运行 `npm run admin:credentials` 生成新一套凭据。在托管平台同时更新 `ADMIN_PASSWORD_HASH` 和 `ADMIN_SESSION_SECRET` 并使新配置生效。新密码和新会话密钥生效后，旧登录会话失效，需要重新登录。

“退出登录”清除当前浏览器的管理 Cookie，并在服务端撤销当前会话。单一密码代表同一管理者权限，没有多账号角色与团队成员管理。后台密码遗失时，通过部署账户重新设置哈希及会话密钥；不能从哈希还原原密码。

## 可选的 Sites 账号登录

当前交付默认使用 `ADMIN_AUTH_MODE=password`。仅在使用 Sites 托管且有意启用原有账号登录时，才设置 `ADMIN_AUTH_MODE=chatgpt`，并配置所有者邮箱白名单 `ADMIN_EMAILS` 与访问验证标记 `ADMIN_AUTH_READY=true`。独立 Cloudflare 部署使用密码模式，不依赖这些 Sites 身份头或白名单设置。不要在独立部署中将普通请求头当作可信的账号身份。

## 公开仓库与配置边界

实际后台密码、哈希、会话密钥、Cloudflare 或 GitHub Token、生产环境文件和用户数据都不属于公开源码。源码可以公开，实际凭据通过私有交付信息和部署平台 Secret 管理。

本项目包含 Workers 部署命令，不包含已经授权的 GitHub Actions 持续部署。将代码推送 GitHub 后，不会自动创建 D1、填写环境变量或发布 Worker；按上面的步骤完成自己的部署账户设置即可。

## PV 补丁升级

2026-12-01 访问统计需要新增 `0001_page_views.sql`。先覆盖补丁源码，再执行 `npm run cloudflare:migrate`，然后执行 `npm run cloudflare:deploy`。已有数据、后台密码及 Secret 沿用；不要重建数据库或重新运行凭据生成。当前 Sites 托管通过标准版本发布应用追加迁移。详见 [PV_PATCH.md](PV_PATCH.md)。
