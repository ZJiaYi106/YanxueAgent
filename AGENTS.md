# 研学Agent 项目协作说明

- 项目是 Next.js 14 前后端一体应用；`npm run dev -- -p 3000` 同时提供前端与 `/api/*` 后端。
- 验证命令：`npx tsc --noEmit`；完整验证用 `npm run build`。
- 重要：不要在 dev server 运行时执行 `npm run build`。先停止 dev server，再构建，最后重启 dev server；否则 `.next` 开发/生产缓存混杂会导致前端 chunk 404、页面无法 hydration。
- 本项目目录当前不是 git 仓库，不能用 `git diff` 审计改动。
- WorkBuddy 产物在 `workbuddy-sync/inbox/`；PPT 页面编辑必须按 `ppt/presentation.xml` 的 `sldIdLst` 真实放映顺序解析，不能简单假设视觉页码等于 `slideN.xml` 文件名。
