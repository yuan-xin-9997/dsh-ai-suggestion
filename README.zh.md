# AI 下一句建议

**在 DeepSeek Harness 的输入框里，用灰色幽灵文字预测你下一句要发什么；按 `Tab` 变成可编辑草稿，按 `Esc` 忽略，不会自动发送。**

这是一个 [DeepSeek Harness](https://github.com/deepseek-ai)（DSH）插件。一轮回复结束、输入框空着的时候，它让当前会话正在用的模型预测一句你接下来可能输入的话，并画在你准备打字的位置。接受预测只是把空草稿填上，发不发、改成什么，仍然由你决定。

[English](README.md) · **写这篇插件的经过：** [按一下 Tab 就能接着聊：DSH 下一句建议插件](https://www.yuan-xin.top/archives/tab-dsh-20261207-3ca6d2)

---

**许可证：** MIT · **版本：** 1.0.0 · **验证环境：** DSH 0.4.0-rc.1（macOS，Web profile） · **平台：** macOS、Windows、Linux

![输入框为空时，灰色幽灵文字预测下一句](docs/preview.png)

## 目录

- [为什么做这个插件](#为什么做这个插件)
- [功能](#功能)
- [安装](#安装)
- [使用](#使用)
- [工作方式](#工作方式)
- [配置](#配置)
- [隐私与开销](#隐私与开销)
- [兼容性与边界](#兼容性与边界)
- [开发](#开发)
- [排查](#排查)
- [相关链接](#相关链接)
- [许可证](#许可证)

## 为什么做这个插件

Agent 回答完的那一刻，通常是一个小 decision point：跑测试、写提交说明、收紧 diff，还是问一句刚才改了什么。大多数时候，下一句从最近两条消息就能猜出来，但你还是得自己敲。ChatGPT 在 Codex 桌面端做的 **Composer Predictions**，以及 Claude Code 的 **prompt suggestions**，都是同一个交互：空输入框里出现一句灰色预测，按 `Tab` 变成可编辑草稿，你不按发送就不会发出去。

DSH 已经有做这件事需要的三个东西：真实的 Session 日志、能读到精确草稿状态的输入框，以及每个会话自己的模型路线。缺的是中间那层很小的预测逻辑。这个插件补的就是这层，并且尽量守住几条边界：

- 只读**当前会话**，不碰别的记忆。
- 默认沿用这个会话**正在用的模型路线**，只有配置了才换。
- 按**上下文指纹缓存**，重渲染或清空草稿不会重复请求。
- 预测**不写进** Session 日志，也**不会自动发送**。

目标是让它像输入框自带的功能，而不是一个面板、弹窗或第二个聊天窗口。

## 功能

| 功能 | 说明 |
| --- | --- |
| **内联幽灵文字** | 画在输入框正文的起始位置，字体、行高和草稿一致。 |
| **Tab 或点击接受** | 把空草稿替换成预测文字，仍然可以编辑，不会发送。 |
| **可见的操作提示** | 预测后面跟着一个很小的 `Tab` 键帽，也可以直接点击。纯灰字很容易被当成已经填好的内容。 |
| **Esc 忽略** | 忽略这一条，直到上下文变化。 |
| **打字即隐藏** | 一开始输入预测就消失，你的草稿不受影响。 |
| **看时机出现** | 只在助手回复完、会话空闲、输入框为空时出现。新会话、第一轮之前、Agent 运行中都不出现。 |
| **跟随会话路线** | 用最新 `request/header` 记录的 provider 和 model；没有就退回 Agent 创建参数，再退回全局默认。 |
| **可指定独立路线** | 同时写 `provider` 和 `model`，可以把预测固定到更便宜的模型。 |
| **上下文指纹缓存** | 同一个上下文只请求一次，重复调用直接读内存。 |
| **跟随主题** | 只用主题 token，亮色和暗色都不需要第二套样式。 |
| **没有外部服务** | 浏览器只调用同源 Host 路由；Host 读的是自己已经持有的 Session。 |
| **桌面键盘优先** | 在粗指针设备上隐藏浮层，因为那里没有 `Tab` 键可以接受。 |

### 不是每轮都有

预测允许为空。模型判断不出下一步时，指令要求它返回空；和最近用户消息或最后一条助手消息重复的预测，Host 也会过滤。这个功能应该偶尔出现、出现得有用，而不是每次都硬凑一句。

## 安装

要求：DSH 0.4.0-rc.1 或之后的 0.4.x 版本，随版本提供 `connection`、`sessionQuery`、`llm` 三个服务。不需要单独装 Node.js，插件跑在 Harness 里面。

1. 克隆仓库：

   ```bash
   git clone https://github.com/yuan-xin-9997/dsh-ai-suggestion.git
   ```

2. 在 DSH 打开 **插件 → 添加插件**，选择克隆下来的目录。插件管理器会把它装进当前 profile。
3. 按提示启用，然后**刷新页面**（`Ctrl+R` / `Cmd+R`），让浏览器半边加入模块图。Host 半边在插件行激活后就已经生效。
4. 发一条消息，等 Agent 回复完。输入框空着的时候，稍等片刻就会出现预测。

也可以在命令行安装本地目录：

```bash
dsh plugin --profile <profile> add link:/absolute/path/to/dsh-ai-suggestion
```

## 使用

1. 完成一轮对话，Agent 回答完，会话进入空闲。
2. 看空的输入框：出现一句灰色文字，右侧有 `Tab` 键帽。
3. 按 `Tab`（或点击右侧的小键帽），它变成可编辑草稿。改完按回车发送。
4. 按 `Esc` 忽略，或者直接开始打字，预测立刻消失。

只有当预测可见、并且焦点在输入框的可编辑区域时，`Tab` 才会被拦截；其他地方保持原本的键盘行为。

## 工作方式

![一次预测从输入框到模型再回来的路径](docs/flow.png)

浏览器不发送对话正文，只发 `{ sessionId }`。Host 通过 `ctx.sessionQuery.readSession` 读取经过重放校验的 Session 日志，取最近的人类消息和助手正文，再从最新 `request/header` 解析模型路线。预测通过 `ctx.llm.prepareCall()` 发一次辅助请求，由 DSH 校验模型能力并套用适配器默认值。

输出会被压成一行、去掉标签和包裹引号、按长度截断，并和最近消息比较以过滤重复。Host 返回 `contextVersion` 指纹；浏览器记住被忽略的版本，Host 对相同指纹直接读内存缓存。

### 代码地图

| 路径 | 作用 |
| --- | --- |
| `index.js` | Host 路由、请求校验、上下文提取、模型调用、缓存、错误映射。 |
| `lib/config.js` | 配置归一化和安全范围。 |
| `lib/context.js` | 人类/助手消息提取、模型路线解析、上下文指纹。 |
| `lib/prompt.js` | 预测系统提示、JSON 框定、输出清洗、重复过滤。 |
| `lib/llm.js` | 一次带取消的 `prepareCall`/`stream` 请求。 |
| `client.js` | 输入框浮层、防抖、`Tab`/`Esc`、主题样式。 |
| `locale/en.json`、`locale/zh.json` | 插件管理器的标题、描述和详情文档入口。 |
| `docs/DETAIL.md`、`docs/DETAIL.zh.md` | 插件详情页。 |
| `test/*.test.js` | Host、配置、上下文、提示词和浏览器注册测试。 |

## 配置

插件行位于 profile 的 `cordis.patch.yml`。同名覆盖会替换整个 `config` 映射，所以请把还需要保留的字段一起写上。

```yaml
- id: ai-suggestion
  name: "dsh-ai-suggestion"
  config:
    enabled: true
    maxMessages: 8
    maxChars: 3600
    maxSuggestionChars: 72
    maxOutputTokens: 512
    timeoutMs: 15000
    # provider: opencode-go
    # model: deepseek-v4.1-flash
    # reasoningEffort: low
    debug: false
```

| 键 | 默认值 | 含义 |
| --- | --- | --- |
| `enabled` | `true` | 关闭预测，不必卸载插件。 |
| `maxMessages` | `8` | 带入的最近人类/助手消息条数，超出时从旧到新丢弃。 |
| `maxChars` | `3600` | 会话摘录的总字符预算。 |
| `maxSuggestionChars` | `72` | 预测文本的硬上限，也参与缓存指纹。 |
| `maxOutputTokens` | `512` | 辅助请求的输出 token 上限。DeepSeek V4.1 Flash 会先花一部分 token 推理，再给可见的那一行。 |
| `timeoutMs` | `15000` | 端到端超时；超时的预测直接跳过。 |
| `provider`、`model` | 未设置 | 两个一起写，才能把预测固定到别的模型。只写一个不会生效。 |
| `reasoningEffort` | 未设置 | 固定推理强度；不写就用该路线支持的最低档。 |
| `debug` | `false` | 向 Host 日志输出字符数（不输出对话内容）。 |

另外有一个小的诊断路由 `GET /api/dsh-ai-suggestion/health`，会返回当前限制和配置的路线，不读取 Session。

## 隐私与开销

- 会话摘录只发给这个 Harness 正在使用的模型路线。插件没有外部服务、没有遥测、没有统计。
- Host 不记录消息正文。打开 `debug` 也只输出生成的字符数和模型路线。
- 同一个上下文指纹只请求一次，重复请求由进程内缓存返回，Host 退出即清空。
- 每次预测会消耗一次很小的辅助请求；把 `enabled` 关掉就完全不发。

预测只是辅助，不是事实。接受并发送之前，内容仍由你自己负责。

## 兼容性与边界

- **在 DSH 0.4.0-rc.1 的 macOS Web profile 验证。** 当前支持 DSH 0.4.x（`package.json` 的 `engines.dsh` 声明为 `^0.4.0-rc.1`）。Host 需要 `connection`、`sessionQuery`、`llm`；浏览器半边需要 `slots` 和 `locale`。这些都在标准 Web 和桌面 profile 里。
- **只按标准输入框定位。** 浮层画在标准输入框正文的起始位置。随版本提供的输入框不会在正文上方渲染 `accessory`；自定义输入框如果这么做，正文会下移，幽灵文字也需要同样的偏移。
- **一次一条，只占一行。** 下一步有时是一整段话或一个文件，这个插件不会去预测那种内容。
- **不会自动发送。** `Tab` 只调用 `inputActions.setDraft()`，不会调用 `submit()`。
- **不保证每次都有。** 模型可能返回空、超时，或者给出一条你不想要的建议。这是正常状态，界面不应该为此弹错误。
- **跳过斜杠命令。** `/goal` 这类是命令，不是普通输入。
- **触摸设备隐藏浮层。** 这个功能围绕 `Tab` 设计；粗指针设备上不会请求，也不会绘制预测。

## 开发

插件没有运行时依赖，也没有构建步骤。跑测试用 Node.js 22+ 就够。

```bash
cd dsh-ai-suggestion
npm test
# 或者
node --test test/*.test.js
```

测试用 Host 替身模拟 `connection.fetch.register`、`sessionQuery.readSession` 和 `llm.prepareCall`，因此不用启动 Harness、不用真的调模型，也能覆盖真实路由、提示词、缓存和错误路径。浏览器测试直接执行 `client.js`，用 React 替身断言浮层注册和无建议时的空渲染。

想在本机边改边看：把 checkout 作为 linked bundle 安装，改完文件后刷新页面看浏览器半边；Host 半边会随 Loader 行重载，具体行为见 DSH 插件文档。

## 排查

| 现象 | 检查 |
| --- | --- |
| 一直没有预测 | 输入框是空的吗？助手回复完了吗？bundle 启用了吗？页面刷新了吗？ |
| 出现得慢 | 默认有 900 ms 防抖，再加一次模型请求。provider 慢就调大 `timeoutMs`，或者调小 `maxOutputTokens`。 |
| 用错了模型 | 会话最新 `request/header` 优先。要固定别的路线，就在插件配置里同时写 `provider` 和 `model`。 |
| `Tab` 没反应 | 预测必须可见，焦点必须在输入框的可编辑区域。 |
| 请求返回 401 | 浏览器必须从同一个已认证的 DSH 源调用路由；直接在新标签页打开 API 地址不是预期路径。 |
| 详情页提示元数据错误 | 重新安装 bundle；`locale/*.json` 和 `docs/*` 要一起打包。 |

## 相关链接

- [DeepSeek Harness](https://github.com/deepseek-ai) — 宿主应用和插件 API。
- [ChatGPT Composer Predictions](https://learn.chatgpt.com/docs/features/composer-predictions) — 这个插件跟随的交互：空输入框里一条建议，`Tab` 变成可编辑草稿，不会自动发送。
- [Claude Code prompt suggestions](https://code.claude.com/docs/en/interactive-mode) — Claude Code 里的同一交互；[内联 `Tab` 提示的 issue](https://github.com/anthropics/claude-code/issues/76591) 是这个插件画键帽、而不是只靠灰字的原因。
- [Codex desktop issue #56852](https://github.com/openai/codex/issues/56852) — 有人希望一次给三条可选建议；这个插件刻意只给一条。
- [dsh-side-reviewer](https://github.com/yuan-xin-9997/dsh-side-reviewer) — 另一个开源 DSH 插件，也是这个仓库的结构参考。

## 许可证

MIT，见 [LICENSE](LICENSE)。
