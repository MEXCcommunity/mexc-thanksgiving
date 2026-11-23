import { randomBytes, pbkdf2Sync } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

// This file contains no credentials. Each run creates a fresh private local set.
const folder = path.resolve('.local/private-admin');
const secretsPath = path.join(folder, 'admin-secrets.json');
if (existsSync(secretsPath)) throw Error('Private credentials already exist. Keep them, or move the private folder before generating a new set.');
const password = 'MEXC-' + randomBytes(18).toString('base64url');
const salt = randomBytes(16).toString('hex');
const digest = pbkdf2Sync(password, Buffer.from(salt, 'hex'), 100000, 32, 'sha256').toString('hex');
const secrets = {
  ADMIN_AUTH_MODE: 'password',
  ADMIN_PASSWORD_HASH: `pbkdf2_sha256$100000$${salt}$${digest}`,
  ADMIN_SESSION_SECRET: randomBytes(32).toString('hex'),
};
mkdirSync(folder, { recursive: true, mode: 0o700 });
writeFileSync(secretsPath, JSON.stringify(secrets, null, 2) + '\n', { mode: 0o600 });
writeFileSync(path.join(folder, 'admin-credentials.txt'), [
  'MEXC 感恩节活动后台私人凭据',
  '后台路径：/admin',
  '登录方式：无需用户名，输入以下独立管理密码',
  `后台密码：${password}`,
  '登录有效期：8小时；退出后当前浏览器登录状态清除',
  '',
  '此文件和 admin-secrets.json 只供站点管理员保管，不能上传到公开 GitHub 仓库。',
  '重新部署时，在托管平台设置 admin-secrets.json 中的三个环境变量。',
  '更改密码时生成一套新凭据并更新服务器配置，旧登录会话随之失效。',
].join('\n') + '\n', { mode: 0o600 });
console.log('Created private credentials under .local/private-admin/ (excluded from Git).');
