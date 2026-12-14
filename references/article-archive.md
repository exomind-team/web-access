---
title: 网页文章 → Markdown 留档：索引与路由
updated: 2026-12-13
scope: 本机能力的入口路由；抽取与核验本体在 web-down skill
---

# 网页文章 → Markdown 留档

> 本文件是**入口路由**。凡任务形如「把这篇网页/公众号/知乎文章弄成 Markdown」
> 「留档」「正文提取」「无损转写」「对照原文」，先读这里。

## ★ 动手前先看：能力已经收进 `web-down`

2026-12-13 起，正文抽取与保真核验不再是散落脚本，而是 skill
**`web-down`**（`C:\Users\56506\.agents\skills\web-down`，
`C:\Users\56506\.claude\skills\web-down` 是 junction）。

**默认走它，不要重写抽取器。**

```
web-access  取 HTML  ──>  web-down  抽正文 / 出 MD / 验保真  ──>  按 §4 落盘
```

```bash
S="C:/Users/56506/.agents/skills/web-down/scripts"
python -I "$S/extract.py" raw.html --profile weixin --format obsidian \
    --images-dir ./imgs --out art.md
python -I "$S/verify.py" self raw.html art.md --profile weixin
```

已有 profile：`weixin` / `zhihu` / `generic`。**新平台加 profile，不要在调用处写
分支。** 详见 `web-down/references/platforms.md` 与 `fidelity.md`。

**web-down 当前未覆盖的**（所以下面 §2 仍要读）：

- 批量抓取（几十篇以上）→ `文集存档/tools/` 的断点续跑与风控检测；
- 落盘到哪个库、frontmatter 怎么写 → §4；
- 正文是纯图片 → §3.4，需要读图，web-down 只能核到图数；
- MHTML 本地存档 → §2.3。

## 一、先判断任务属于哪一类

| 你的情况 | 去哪 | 说明 |
|---|---|---|
| 单篇，要 Markdown | **`web-down`**（`extract.py`） | 默认路径 |
| 单篇，只要内容不要文件 | 本文件 §3 抓取路由 → 直接读页面 | 不必产出 Markdown |
| 要**落到某个 Obsidian 库**并长期保留 | `web-down` 出文件 → §4 落盘规矩 | 各库 frontmatter 约定不同 |
| 要**批量**（几十篇以上、同一公众号/同一站） | §2 生产工具（`文集存档/tools/`） | 已有断点续跑、风控检测 |
| 要**证明没丢字** | `web-down` 的 `verify.py`（`self` / `cross`） | 见 `web-down/references/fidelity.md` |
| 文章正文**是图片**（长图/金句卡） | §3.4 | 要走图，不是走文本 |
| 要出版级（EPUB、可溯源、原文对照） | 不是本文件 → 用 `rta`（`C:\Users\56506\.agents\skills\rta`） | 目标不同，不要混 |

## 二、本机已有资产（三处，互不相通）

### 2.1 生产工具：`H:\A137442\Document\文集存档\tools\`

2026-12-10~11 建立，服务 4,234 篇公众号存档。**唯一经过批量实战验证的一套。**

| 脚本 | 用途 | 复用价值 |
|---|---|---|
| `fetch_rizi.py` | curl 抓取 + `#js_content` 抽取 + 风控检测 + 断点续跑 | ★★★ 抽取与风控逻辑可直接搬 |
| `fetch_by_csv.py` | 任意 CSV（序号/标题/链接）驱动抓取 | ★★ 换数据源即可用 |
| `fetch_noseq_ego.py` | ego-browser 批采（curl 被拦时） | ★★ ego 兜底范式 |
| `run_batches.py` | 分批调度、批间不间断 | ★ |
| `add_frontmatter.py` | 按 CSV 补 frontmatter，匹配不到不编造 | ★★ 「不猜值」的写法值得抄 |

`fetch_rizi.py` 里三个**必须复用的细节**：

1. **正文结束标记优先级**：`first_sceen__time` → `js_tags_preview_toast` → `rich_media_tool` → `js_article_bottom_bar`。用最后那个会把「预览时标签不可点／关注该公众号」等 UI 文案吃进正文（约 100 字）。
2. **切点回退**：找到结束标记后 `rfind("</div>", i, j)`，避免脚本残片。
3. **风控判据**：正文含 `环境异常` 且无 `id="js_content"` → 判 `RISK_CONTROL`，**立即停止整轮**，不是跳过继续。

### 2.2 结构转换：`G:\Downloads\treedong-archive-20261108\scripts\`

WordPress 全站 85 篇的归档工具，用 **turndown + turndown-plugin-gfm**。

- `build-archive.cjs`：HTML→MD + 附件本地化 + frontmatter 生成 + 未找到附件的显式声明。
- `download-assets.cjs`：附件下载。
- 值得抄的两点：`localAsset()` 会把远程 URL 映射到本地文件名并做 `encodeURIComponent`；找不到本地副本时**保留原站链接并写出缺失清单**，不静默丢弃。

### 2.3 零散脚本

| 位置 | 能力 | 状态 |
|---|---|---|
| `G:\ai_manage\agent-loop\.tmp\tools\wx_extract.py` | 公众号 → 纯文本，`HTMLParser` 按块切 | 实现比正则健壮，**但在 `.tmp` 里，随时可能被清** |
| `H:\...\ExoTest\agents\rss_infosource_collector\scripts\converter.py` | 纯正则 HTML→Markdown（标题/列表/表格/图片/代码块） | 无生产使用痕迹，属孤岛 |
| `H:\...\ExoTest\003-集体项目\exomind-skills\skills\mhtml_extractor\` | MHTML（MIME + quoted-printable）解析 | 能跑，但 2026-12-13 实测 `--clean` 输出的是 MIME 头而非正文，**未经生产验证** |
| `mhtml_analyzer\` | 同上，更薄的一层 | 孤岛 |

## 三、抓取路由（按平台）

> 站点先验知识在 `references/site-patterns/`，**确定域名后必须先读对应文件**。

| 平台 | 首选 | 兜底 | 已知坑 |
|---|---|---|---|
| 微信公众号 | **curl** + 常规 UA + `Referer: https://mp.weixin.qq.com/` | ego-browser 读 `innerText` | 图片真实地址在 `data-src` 不在 `src`；发布时间在 inline script `var ct` 不在 `#publish_time`；正文可能的**图注是 `<p>`**（见 §5.2） |
| 知乎专栏 | **CDP/ego 读登录态 DOM** | 静态请求（易 403） | 正文容器 `.Post-RichTextContainer / .Post-RichText / .RichContent-inner`；**图注是 `<figcaption>`**；正文里的实体词链接指向 `zhida.zhihu.com/search`，是站方自动生成的，**不是作者原文出处** |
| 小红书 | CDP（跳过静态层） | — | 强反爬 |
| 一般博客 / 新闻站 | curl 或 Jina（`r.jina.ai/<url>`） | WebFetch | Jina 省 token 但有信息损耗，不能用于「无损」验收 |
| MHTML 本地存档 | `mhtml_extractor` | 手工 MIME 解析 | 见 §2.3，先小样验证 |

### 3.4 正文是图片时

先看 `<img>` 数、文本长度。若文本远小于图片承载的信息（例：8 张长图、正文 0 字），**不要报「正文为空」**——逐张下载后读图。已发生过的实例：2026-11-07 汤质文章、2026-12-02 同系列。

## 四、落盘规矩（各库不同，别套用）

| 目标 | 位置 | 图片 | frontmatter |
|---|---|---|---|
| `life-panel` | `000-收集箱/<日期> <标题>.md`；配图进 `$attachment/<文章名>/` | **本地化**，`![[<文章名>/01 xxx.jpg]]` | `source/title/author/published/collected/备注` |
| `文集存档` | `<公众号名>/`，文件名含序号 | **只留外链**（现行规矩） | `seq/title/date/source/author/url/indexed` |
| `树洞归档` | `<作者>/YYYYMMDD 标题.md` | 本地 `_assets/` | WordPress 原字段全保留 + `archived-at` |
| 临时分析 | `E:\tmp\<任务名>\` | 随意 | 无 |

**图片策略应随归档目标变，不要写死在抓取器里。** 金句卡类文章丢外链就等于丢内容（例：模型树两篇共 83 张金句卡）。

## 五、保真核验

> 做法已收进 `web-down`：`scripts/verify.py`（`self` / `cross`）。
> 完整判据见 `web-down/references/fidelity.md`。下面只记本文件需要的结论。

### 5.1 为什么不复用现有两套

| 工具 | 方法 | 为什么不适用网页 |
|---|---|---|
| `paper-to-markdown/scripts/verify_faithful.py` | 非空白可见字符**多重集计数**（`--scope alnum\|visible`） | 只比计数，无位置信息；输入是 PDF 文本流 |
| `rta/scripts/epub_static_diff.py` | diff-match-patch **逐字符对齐** | 输入契约要求 EPUB 内 `blockquote>p.original` + `p.rewritten` 成对段落 |

### 5.2 判据（2026-12-13 已验证）

**去掉 Markdown 呈现标记后，正文可见字符与源页面逐字符一致。** 字数相等、相似度
99%、目测完整，都不算。

```bash
S="C:/Users/56506/.agents/skills/web-down/scripts"
python -I "$S/verify.py" self raw.html art.md --profile weixin   # 退出码 0/1/2
```

实测：知乎《价值交换》4,184/4,184；公众号同篇与知乎版正文主体 4,060/4,060。

### 5.3 跨平台交叉验证是最强手段

```bash
python -I "$S/verify.py" cross weixin.html zhihu.html \
    --profile-a weixin --profile-b zhihu
```

按段落块对齐，取「共享核心」；差异全在核心之外就通过。已验证的差异结构
（《价值交换》，公众号 vs 知乎）：

| 差异 | 公众号 | 知乎 | 性质 |
|---|---|---|---|
| 开头 | 114 字「这是思维有了模型的第18篇模型…」 | 换成老子引言 + 「首发于公众号」+「感谢《读者》」 | **平台适配，非改稿** |
| 图注 | 3 条图注是 `<p>`，在正文文本流里 | 3 条是 `<figcaption>`，不在文本流里 | 结构差异 |
| 结尾 | 「以上，分享给你。」与「最后用刘润…」分两段 + 尾句 | 合并成一段，删尾句，加 68 字署名 | 平台适配 |
| 图片 | **14 张** | **12 张** | 差 2 张：顶部公众号横幅 + 结尾金句卡 |

**结论：图数差异可直接当完整性信号**——差值与已知结构件对得上，就说明没漏。

**做「原文对照」时，必须先剥离首尾的平台自带增删**，否则会把「知乎删了 114 字」误判成作者改稿。

## 六、web-down 尚未覆盖的（2026-12-13）

已收进 `web-down`：单篇正文抽取、Markdown 渲染、图片本地化、元数据、保真核验。

仍在本文件范围内：

1. **批量抓取**（几十篇以上）：`文集存档/tools/` 的断点续跑、风控检测、CSV 驱动，
   `web-down` 不含调度与限速。
2. **各库落盘规矩**：§4。
3. **纯图片正文**：`web-down` 只能核到图数，内容完整性靠逐张读图。
4. **MHTML 本地存档**：`exomind-skills/mhtml_extractor` 属于孤岛，2026-12-13 实测
   `--clean` 输出 MIME 头而非正文，未接流程。
5. **`文集存档` 与抓取工具之间仍无程序化联系**：生产脚本按 CSV 序号驱动，不走
   `web-down` 的 profile。

历史遗留、现已可删的槽位：`pdf-ocr`（空目录）、`web-article-to-markdown`（空壳，
2026-12-13 已删）。

## 七、历史工作记录（避免重复劳动时先查这张表）

| 日期 | 对象 | 做法 | 留下什么 |
|---|---|---|---|
| 2026-11-07~08 | 树洞站 85 篇全站 | turndown + 附件下载 | ✅ `build-archive.cjs` |
| 2026-11-07 | 汤质公众号（纯图片正文） | 8 张长图逐张读 | 无 |
| 2026-11-22 | 牧之野《最大的灰犀牛》+ 合集 | CDP 顺合集页 | 无 |
| 2026-11-30 | T3Code 相关文章 | 读 + 对照 | 无 |
| 2026-12-02 | 汤质《最大诚意》 | 图片正文 + 评估 | 无 |
| 2026-12-03 | 公众号文章 → 开发规范 | 读 + 吸收 | 无 |
| 2026-12-04 | 日子系列两篇 | 提取正文 | 无 |
| 2026-12-10 | ego lite 介绍文 | CDP 读 | 无 |
| 2026-12-10~11 | 牧之野全系列 4,234 篇 | 整套抓取工具链 | ✅ `文集存档/tools/` |
| 2026-12-13 | 知乎《价值交换》 | DOM 抓取 + 逐字符比对 | 见 `life-panel/000-收集箱/` |

**11 次里只有 3 次留下可复用工具，其余 8 次做完即散；保真核验此前只做对过 1 次（最后一行）。**
