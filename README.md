# BioMedLens 证析

协议驱动的生物医学证据检索工作台，支持中英文界面。

**在线使用：<https://biomedlens.wshaoo003.chatgpt.site>**

工作流：`Protocol → Retrieve → Screen → Synthesize`。

## 本仓库的范围

这是当前在线网站的独立源码快照，不是整个 Python 研究系统、竞赛资料或本地数据库的备份。网站的词法排序与证据展示不能等同于完整研究系统中的已训练模型或全文审计任务。

- Europe PMC 检索 PubMed 索引文献（`SRC:MED`），返回真实 PMID、摘要与元数据。
- Europe PMC 无可用结果且请求失败时，使用 NCBI PubMed 回退。
- 展示检索策略、来源、排序解释、人工筛选及可追溯证据整理。
- Cloudflare D1 保存共享缓存、查询锁和上游限流状态。
- 重复查询命中缓存；上游失败时可保留带原检索日期的历史结果。
- PMCID 仅表示存在 PMC 记录，不自动等于已验证的开放获取全文或已完成全文核验。

本系统用于科研证据发现，不用于诊断或治疗决策；摘要中缺失的结论不会自动补全。

## 本地运行

需要 Node.js 24 LTS 和 npm。源码要求 Node.js 至少 22.13.0，自动检查使用 Node.js 24。首次安装需要网络。

```bash
git clone https://github.com/wshaoo003-oss/biomedlens.git
cd biomedlens
npm ci
npm run build
```

首次初始化本地 D1 表（已有表时不要重复执行）：

```bash
npx wrangler d1 execute DB --local --persist-to .wrangler/state --config dist/server/wrangler.json --file drizzle/0000_bouncy_kinsey_walden.sql
```

随后启动开发服务，打开终端显示的网址：

```bash
npm run dev
```

未初始化 D1 时，检索可降级为进程内缓存，但不具备跨实例协调能力。生产部署必须配置共享数据库。实际健康状态以 `/api/health` 为准。

## 自动检查

```bash
npm test
```

该命令执行生产构建与 Node 测试，覆盖页面渲染、传输重试、超时、主备切换、查询合并、缓存、共享锁和熔断。测试使用模拟文献响应，不向真实上游发送检索请求。GitHub Actions 对 push 和 pull request 执行相同检查。

## 运行机制

`POST /api/search` 接收：

```json
{"query":"sarcopenia resistance training muscle strength", "limit":12}
```

最多返回 20 篇。响应包含论文、策略轨迹、来源、缓存状态、真实 API 调用数、重试数和延时。请求失败与真正零命中分别返回错误状态和成功空结果，不混淆两者。

检索时间预算为 26 秒。成功结果保鲜 15 分钟，空结果或部分结果保鲜 1 分钟；上游故障时，非空缓存可使用至 24 小时，界面会标示原始检索日期和缓存提示。缓存命中不消耗外部检索调用。上游限流仍可能发生，主备切换和缓存不是无限可用性的承诺。

`GET /api/health` 只检查应用及共享存储，不访问文献提供方。

## 部署说明

GitHub 用于源码管理与自动构建，**GitHub Pages 不能独立运行本系统的服务端检索路由和共享数据库**。完整在线网站继续使用上方链接。

现有构建目标为 Cloudflare Workers + D1，由 Sites 托管工作流部署。`.openai/hosting.json` 仅保留 `DB` 绑定名称，移除了原站项目 ID；克隆不会自动获得原站部署权限或数据库访问权。独立生产部署需要自己的托管项目、D1 数据库、迁移及发布配置，本仓库未配置 GitHub 自动发布到原站。

筛选状态与浏览器内工作区不代表服务端用户账户系统。不要在公共设备提交患者隐私或敏感检索信息。

## 目录

```text
app/EvidenceStudio.tsx    四步工作台
app/api/search/route.ts   检索 API、缓存与查询合并
app/api/health/route.ts   存储健康检查
app/lib/retrieval.ts     Europe PMC 主检索与 PubMed 回退
app/lib/ncbi.ts          NCBI 有限重试与超时
app/lib/search-store.ts  D1 缓存、共享锁及熔断
worker/index.ts          Worker 请求入口
db/                     数据库模型
drizzle/                数据库迁移
tests/                  自动回归测试
public/                 必要产品图片
```

## 安全与来源

不提交 `.env`、API 密钥、数据库文件、浏览器状态、模型缓存、原始全文或私有评测标签。不要将原站凭据写入 GitHub Actions 日志或源码。

文献元数据和摘要来自 [Europe PMC](https://europepmc.org/RestfulWebService) 与 [NCBI E-utilities](https://www.ncbi.nlm.nih.gov/books/NBK25501/)。论文、图片及第三方依赖仍受各自许可约束。仓库暂未声明开源许可证；公开可见不代表授予任意再分发或商用许可。

源码基线：在线稳定版本的提交 `640f7829c8e8fc8cb8b90e4ad9483348305277a3`。此仓库使用新的独立 Git 历史，不包含原托管历史。
