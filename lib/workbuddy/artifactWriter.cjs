// Next.js 与独立 MCP 进程共用一把文件锁。清单必须在锁内重新读取。
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

async function withFileLock(file, action) {
  const lock = `${file}.lock`;
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.mkdir(lock);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (attempt >= 200) throw new Error(`等待 WorkBuddy 文件锁超时：${path.basename(file)}，请确认其他写入任务已结束后再试`);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  try {
    return await action();
  } finally {
    await fs.rmdir(lock);
  }
}

async function withManifest(manifestPath, edit) {
  return withFileLock(manifestPath, async () => {
    const raw = await fs.readFile(manifestPath, 'utf8').catch(e => {
      if (e.code !== 'ENOENT') throw e;
      return '{"records":{}}';
    });
    const manifest = JSON.parse(raw);
    const value = await edit(manifest);
    const tmp = `${manifestPath}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(manifest, null, 2));
    await fs.rename(tmp, manifestPath);
    return value;
  });
}

async function writeArtifact(manifestPath, inboxDir, name, bytes, meta) {
  return withManifest(manifestPath, async ({ records }) => {
    const { name: base, ext } = path.parse(name);
    // 跨项目重名另存后，同一任务重试也应更新自己的那一份文件。
    const sameDelivery = r => meta.projectId && r?.projectId === meta.projectId &&
      r.jobId === meta.jobId && r.target === meta.target;
    const existing = records[name];
    const retry = Object.values(records).find(r => r.requestedName === name && sameDelivery(r));
    const taken = existing || await fs.stat(path.join(inboxDir, name)).catch(e => {
      if (e.code !== 'ENOENT') throw e;
    });
    const finalName = retry?.fileName || (taken && !sameDelivery(existing) ? `${base}_${randomUUID()}${ext}` : name);
    const tmp = path.join(inboxDir, `.${randomUUID()}.tmp`);
    await fs.writeFile(tmp, bytes);
    await fs.rename(tmp, path.join(inboxDir, finalName));
    records[finalName] = { ...meta, fileName: finalName, requestedName: name, title: meta.title || base, updatedAt: new Date().toISOString() };
    return finalName;
  });
}

function deliveryTargets(target) {
  if (target === 'handbook_both') return ['handbook_student', 'handbook_teacher'];
  if (target === 'all') return ['proposal', 'handbook_student'];
  return [target];
}

function deliveryProgress(job, files) {
  const targets = deliveryTargets(job.target);
  const matched = files.filter(f => f.projectId && f.projectId === job.projectId && f.jobId === job.id &&
    targets.includes(f.target) && (!job.formats?.length || job.formats.includes(f.format)));
  const formats = job.formats?.length ? [...new Set(job.formats)] : [null];
  const pairs = targets.flatMap(target => formats.map(format => ({ target, format })));
  const received = pairs.filter(p => matched.some(f => f.target === p.target && (!p.format || f.format === p.format))).length;
  return { received, expected: pairs.length, complete: received === pairs.length, outputFileNames: matched.map(f => f.fileName) };
}

module.exports = { withFileLock, withManifest, writeArtifact, deliveryTargets, deliveryProgress };
