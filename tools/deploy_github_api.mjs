// 通过 GitHub Git Data API 发布整个项目并启用 GitHub Pages。
// 用法：设置 GH_TOKEN 环境变量（需 repo 权限），然后 node tools/deploy_github_api.mjs [--owner 用户] [--repo 仓库]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
let owner = 'yangshangchen';
let repo = 'sim-city-blitz';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--owner' && args[i + 1]) owner = args[++i];
  if (args[i] === '--repo' && args[i + 1]) repo = args[++i];
}
const token = process.env.GH_TOKEN;
if (!token) {
  console.error('缺少 GH_TOKEN 环境变量。');
  process.exit(1);
}
const API = 'https://api.github.com';
const headers = {
  Authorization: 'Bearer ' + token,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'sim-city-blitz-deployer',
};

async function api(method, urlPath, body, allowFail) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(API + urlPath, {
        method,
        headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
      if (res.ok) return { ok: true, status: res.status, data };
      if (res.status === 404 || res.status === 409) return { ok: false, status: res.status, data };
      if (res.status === 422) return { ok: false, status: res.status, data };
      if (attempt === 4) return { ok: false, status: res.status, data };
      console.warn('  API', method, urlPath, '->', res.status, (data && data.message) || '', 'retry');
    } catch (err) {
      if (attempt === 4) throw err;
      console.warn('  fetch retry:', err.message);
    }
    await new Promise((r) => setTimeout(r, 700 * attempt));
  }
  throw new Error('API request failed');
}

function walk(dir, base, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (entry.isDirectory()) walk(full, base, out);
    else if (entry.isFile()) out.push({ full, rel });
  }
}

async function main() {
  console.log('仓库:', owner + '/' + repo);
  const files = [];
  walk(ROOT, ROOT, files);
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  console.log('待发布文件数:', files.length);

  // Git Data API 在完全空的仓库上创建 blob 会返回 409 "Git Repository is empty"。
  // 先用 Contents API 建一个占位 README 作为初始提交；随后我们的 tree 会覆盖它。
  let refRes = await api('GET', `/repos/${owner}/${repo}/git/ref/heads/main`);
  if (!refRes.ok) {
    console.log('空仓库：通过 Contents API 创建初始提交…');
    const initContent = Buffer.from('# Sim City Blitz\n', 'utf8').toString('base64');
    const initRes = await api('PUT', `/repos/${owner}/${repo}/contents/README.md`, {
      message: 'chore: initialize repository',
      content: initContent,
    });
    if (!initRes.ok) throw new Error('初始化仓库失败: ' + JSON.stringify(initRes.data));
    refRes = await api('GET', `/repos/${owner}/${repo}/git/ref/heads/main`);
  }

  let parentSha = null;
  let baseTree = undefined;
  if (refRes.ok && refRes.data && refRes.data.object) {
    parentSha = refRes.data.object.sha;
    const parentCommit = await api('GET', `/repos/${owner}/${repo}/git/commits/${parentSha}`);
    if (parentCommit.ok) baseTree = parentCommit.data.tree.sha;
    console.log('检测到 main 分支，将创建更新提交。', parentSha.slice(0, 8));
  }

  const treeEntries = [];
  let done = 0;
  const concurrency = 5;
  let cursor = 0;
  async function worker() {
    while (cursor < files.length) {
      const idx = cursor++;
      const f = files[idx];
      const buf = fs.readFileSync(f.full);
      const b64 = buf.toString('base64');
      const r = await api('POST', `/repos/${owner}/${repo}/git/blobs`, { content: b64, encoding: 'base64' });
      if (!r.ok) throw new Error('blob 上传失败 ' + f.rel + ' :: ' + JSON.stringify(r.data));
      treeEntries[idx] = { path: f.rel, mode: '100644', type: 'blob', sha: r.data.sha };
      done++;
      if (done % 20 === 0 || done === files.length) console.log('  已上传', done + '/' + files.length);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const treePayload = baseTree ? { base_tree: baseTree, tree: treeEntries } : { tree: treeEntries };
  const treeRes = await api('POST', `/repos/${owner}/${repo}/git/trees`, treePayload);
  if (!treeRes.ok) throw new Error('创建 tree 失败: ' + JSON.stringify(treeRes.data));
  const treeSha = treeRes.data.sha;

  const message = 'deploy: publish 模拟城市大作战 (online multiplayer + weapon upgrades)';
  const commitRes = await api('POST', `/repos/${owner}/${repo}/git/commits`, {
    message: message,
    tree: treeSha,
    parents: parentSha ? [parentSha] : [],
  });
  if (!commitRes.ok) throw new Error('创建 commit 失败: ' + JSON.stringify(commitRes.data));
  const commitSha = commitRes.data.sha;

  let updateRef;
  if (parentSha) {
    updateRef = await api('PATCH', `/repos/${owner}/${repo}/git/refs/heads/main`, { sha: commitSha, force: false });
  } else {
    updateRef = await api('POST', `/repos/${owner}/${repo}/git/refs`, { ref: 'refs/heads/main', sha: commitSha });
  }
  if (!updateRef.ok) throw new Error('更新 main 分支失败: ' + JSON.stringify(updateRef.data));
  console.log('提交成功:', commitSha.slice(0, 10), 'tree', treeSha.slice(0, 8));

  const pagesUrl = `https://${owner}.github.io/${repo}/`;
  await api('PATCH', `/repos/${owner}/${repo}`, {
    homepage: pagesUrl,
    description: '模拟城市大作战 · 第一人称榴弹枪可破坏城市原型（在线多人竞技 + 武器升级，全部素材程序化生成）',
  });

  // 启用 GitHub Pages（legacy 分支部署，static 站点不需要 Actions）
  let pagesRes = await api('POST', `/repos/${owner}/${repo}/pages`, {
    source: { branch: 'main', path: '/' },
  }, true);
  if (!pagesRes.ok && (pagesRes.status === 409 || pagesRes.status === 422)) {
    pagesRes = await api('PUT', `/repos/${owner}/${repo}/pages`, {
      source: { branch: 'main', path: '/' },
    }, true);
  }
  console.log('Pages 配置:', pagesRes.ok ? '已启用/已更新' : ('HTTP ' + pagesRes.status + ' ' + JSON.stringify(pagesRes.data)));
  console.log('公网地址（构建可能需要 1–2 分钟生效）:', pagesUrl);
}

main().catch((err) => {
  console.error('部署失败:', err && err.message ? err.message : err);
  process.exit(1);
});
