# SecondCashflow · 第二现金流实验

不辞职，不熬夜。用一年业余时间，挑战从零到单月副业实际到账 ¥10,000。每月对账，也记录自己到底做了什么、投入了多久、用了哪些 Skill / 工具、哪些坑还没解决。

## 离线看样例

使用 Node.js 24.2+ 和 Python 3。在项目根目录运行以下命令。无需访问私有仓库、模型或平台 API。

```bash
node --test
node scripts/preview.mjs
python3 -m http.server 18742 --bind 127.0.0.1 --directory tmp/sample-site
```

- [公开样例](http://127.0.0.1:18742/) 与 [录屏模式](http://127.0.0.1:18742/?recording=1) 都读取生成的月度 JSON。桌面端可用顶栏按钮进入录屏，按 Esc 或点退出按钮恢复。原有本机 `?demo=45` 只模拟到账进度，不适合验收月账。
- [后台演练](http://127.0.0.1:18742/admin/?local=1) 只在回环地址开启，空账本保存在页面内存，刷新即清空。不会登录、写入 GitHub 或更新静态样例。
- [脱敏夹具](tests/fixtures/sample.json) 全部为测试数据。选择 2027 年 1 月，确认到账 ¥0、成本 ¥48、净额 −¥48。剪辑 90 分钟关联 Whisper 和剪映，另有录制 30 分钟、等待 40 分钟。日、月主动投入均为 120 分钟。点工具或「待解决」展开任务，查看用途、产出和处置记录。切到 2026 年 12 月核对历史月、未记录与 0 分钟。
- 修改夹具后重跑 `node scripts/preview.mjs` 并刷新。构建会整目录替换输出，勿把账本或其他文件放入输出目录。只对外提供构建目录，避免将工作树中的原始文件当成网站发布。测试账本与截图均在忽略的 `tmp/` 下。

## 按什么口径记录

`data/progress.json` 存放公开配置和空模板。保留历史起始月 `meta.startDate`。只有确认了挑战月份才把 `meta.challengeStart` 从 `null` 改成 `YYYY-MM`。起点不能早于记账月。此前标记为挑战前历史，起点当月算第 1 月，满 12 个月后单独标示。样例里的起点不用于正式数据。

| 记录 | 录入规则 | 确认公开后的范围 |
| --- | --- | --- |
| 每日任务 task | 一项工作一条，可同日多条。日期和任务摘要必填，环节可自填。 | 日期、环节、摘要、主动与等待分钟、工具用途和产出、踩坑详情 |
| 副业收入 income | 按实际到账日和渠道记人民币金额，排除工资、应收款。 | 月度到账与渠道合计 |
| 副业成本 cost | 按副业实际付款日记，排除家庭支出。 | 月度实付总额 |
| 月度复盘 review | 每月一份，填本月总结或下月调整。具体坑跟随任务。 | 总结和调整，缺总结时总览可显示最近一条任务摘要 |
| 内容 posts 与开源作品 tools | 沿用原有发布记录和仓库链接。 | 名称、日期、简介、链接与公开仓库 Star 汇总 |
| 粉丝 followers | 按平台记录当日快照，跨月沿用。 | 已公开平台最近值合计。挑战的粉丝起点仅指新视频账号 |
| 健康 health | 每天一次，睡眠超过 7 小时、活动消耗超过 600 千卡达标，周末陪伴按天计。 | 月度达标天数与体重汇总。另勾选 publishDaily 才展示每日睡眠、消耗和体重折线。撤回摘要或修改日期、数值后需重新授权 |

**时间**以本人主动操作的整数分钟 `minutes` 计，单日合计不超过 1440。AI 等待和渲染另填 `waitMinutes`，不计入主动工作。按任务累加，工具和踩坑均不增加工时。筛选后仍显示全日合计。空白为未记录，0 为确实没有投入，部分缺失时页面标出「部分」。不推算节省工时。

每个任务可填多项 `tools`，每项有名称 `name`、用途 `use` 和可选产出 `result`。可挂一条 `pitfall`，填具体问题 `problem`，用 `resolved` 标示解决状态，选填已尝试的 `tried` 和下次避免办法 `avoid`。在后台和公开页都可按月、工具、解决状态找到任务。

**金额**最多两位小数，按整数分累计。到账和成本均允许明确记 0，未记录的维度为 `null`。净额等于到账减成本，可为负，缺一项就不计算。进度按到账除以万元目标，家庭刚性月开销只解释目标来源。收入渠道含平台激励、商单、AI服务、产品、AI工具商单、会员收费、其他杂项。

## AI 辅助草稿与手工入账

可以让 AI 把**脱敏文字**整理为单条 JSON，再粘贴至后台「导入 AI 草稿」。例如「2026-12-21 剪口播并核对字幕，自己做了 90 分钟，另等了 40 分钟。用 Whisper 转写出 SRT，剪映删停顿。片尾字幕慢两秒，手动前移仍未解决，下次先定剪再转写。」对应 [AI 结构化样例](tests/fixtures/ai-task.json)。只提取明确事实，不填推测值、编号或公开授权。也可直接用以下受限句式。

```bash
node scripts/draft.mjs '2026-12-20 剪辑 核对字幕，主动投入30分钟，等待10分钟'
node scripts/draft.mjs '2026-12-20 平台激励到账0元'
node scripts/draft.mjs '2026-12-20 副业支出48元'
draft_input="$(cat tests/fixtures/ai-task.json)"
node scripts/draft.mjs "$draft_input"
# 人工核对草稿后才运行下一条。重复运行会被拒绝。
node scripts/draft.mjs "$draft_input" --confirm
```

CLI 只写本机 `tmp/draft-sandbox/records.json`。命令参数会留在本机历史中，仅用于测试样例。后台与 CLI 共用 `admin/draft.js` 和 `admin/model.js`。导入支持任务、收支、复盘，先校验字段、日期、单位和范围，再查重，确认时再次检查。任务按同日、同环节和同摘要判重，单行文本会移除换行并去掉首尾空白。收支按同日、同类、同金额及收入渠道判重，复盘每月唯一。自然语言每次只接受一组主动时间和至多一组等待时间，有歧义请拆分或用 JSON。语义相近的改写仍需人工核对。确有两笔相同收支时核对后手工分别录入。

后台点「校验并查重」只预览，点「确认私有入账」后才保存。另行编辑、核对脱敏范围并勾选公开才进入官网。手工表单可独立新增、编辑和删除。保存手工记录与确认草稿各自保留另一边未提交的内容。没有内置模型推理、平台结算 API、账单抓取、工时或工具使用监测。原有页面同步仅重新汇总已录入的数据。

## VPS 本地编译与同步

正式站点在 VPS 本机编译静态文件并由 Web 服务器直接托管，不再依赖 GitHub Pages 工作流。

```bash
# 推荐用法（--previous 省略时默认读取 <out>/data/progress.json）
GITHUB_TOKEN="ghp_xxx" node scripts/sync.mjs \
  --ledger /srv/secondcashflow-data/records.json \
  --out /var/www/secondcashflow \
  --skip-unchanged

# 也可通过环境变量指定路径
LEDGER_PATH=/srv/secondcashflow-data/records.json \
PREVIOUS_PATH=/var/www/secondcashflow/data/progress.json \
OUT_DIR=/var/www/secondcashflow \
GITHUB_TOKEN="ghp_xxx" \
node scripts/sync.mjs --skip-unchanged
```

- **参数与环境变量**：`--ledger`（`LEDGER_PATH`，默认 `.ledger/records.json`）、`--previous`（`PREVIOUS_PATH`）、`--out`（`OUT_DIR`，默认 `_site`）、`--skip-unchanged`（数据未变化时返回未更新状态）。设置 `GITHUB_TOKEN` 可避免 GitHub API 匿名限流；若 API 临时失败，优先按仓库回退历史快照中的 Star 数。
- **历史快照查找优先级**：`--previous` > `PREVIOUS_PATH` > `<out>/data/progress.json` > 文件不存在（`ENOENT`）时回退内置模板 `data/progress.json`。若快照文件存在但损坏或结构非法，会直接报错终止以防静默丢失历史数据。
- **输出目录安全边界**：`--out` 必须为专用输出目录，严禁等于或包含私账文件（含符号链接路径），构建会整树替换输出目录以清除残留文件。

## 隐私与发布边界

- 旧账本仍为记录数组，旧字段和渠道无需迁移。未明确设置 `visible: true` 的旧记录可在私账编辑，默认不计入公开数据。公开总额可能与私账总额不同。公开前应检查本月收支是否完整。
- `scripts/sync.mjs` 的 `buildSite(rows, dir, options)` 经 `scripts/progress.mjs` 校验、按上海日期截断和白名单投影，仅复制指定静态文件和公开 JSON。不会输出私账 ID、备注、收支逐笔明细或未来记录。撤回授权会在下一次成功构建后生效，不会抹去他人已保存的历史副本。
- 工具用途、产出、问题、解决尝试、下次避免和复盘均为面向观众的文字。内部信息只填私人备注。人工核对链接与正文，程序无法识别误填入公开文字的隐私。
- 正式后台沿用原有私有仓库登录和版本冲突检查。令牌只在页面内存保留，不要用于样例。正式发布由 VPS 本地运行 `scripts/sync.mjs` 读取私账与历史 Star 快照。本地演练请使用 `scripts/preview.mjs`，不要运行正式同步入口。

## License

MIT
