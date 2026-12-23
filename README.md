# mineflayer-beyond

**当前版本 `0.1.0` · Minecraft Java 运行时兼容插件**

`@whale-craft/mineflayer-beyond` 为 Mineflayer 扩充新版 Minecraft Java 的协议与游戏行为支持。插件在 Node.js 进程内接入版本数据、注册协议类型并适配上游模块，保留原有 Mineflayer API。

## 版本绑定

每个版本的插件对应一套经过验证的依赖组合。升级 Mineflayer 或数据包时，需要使用对应的插件版本。

| 组件 | 绑定版本 |
| --- | --- |
| `@whale-craft/mineflayer-beyond` | **0.1.0** |
| `mineflayer` | **4.39.1** |
| [`@whale-craft/mc-data-beyond`](https://github.com/whale-craft-dev/mc-data-beyond) | **0.1.0** |
| `minecraft-data` | 3.119.0 |
| `minecraft-protocol` | 1.68.0 |
| `prismarine-chunk` | 1.41.0 |
| `prismarine-physics` | 1.11.1 |
| `prismarine-registry` | 1.12.0 |
| `prismarine-item` | 1.18.0 |
| `prismarine-windows` | 2.10.0 |
| `protodef` | 1.19.0 |

运行环境为 **Node.js 22 或更高版本**，使用 CommonJS。

npm 依赖清单精确声明了上述版本。首次调用 `install()` 时，插件还会检查实际解析到的依赖版本，并验证数据注册及协议类型。版本不一致时会抛出 `BEYOND_PINNED_VERSION`。

## 扩充的 Minecraft 版本

`mineflayer@4.39.1` 原生支持的最高 Java 版本为 26.1。本插件 v0.1.0 扩充以下四个正式版本。

| Minecraft Java | 协议号 | Data Version | 静态数据基础 |
| --- | ---: | ---: | --- |
| 26.2 | 776 | 4903 | 26.1 |
| 26.3 | 777 | 5023 | 26.1 |
| 26.4 | 778 | 5136 | 26.4 独立数据 |
| **26.4.1** | **779** | **5141** | 26.4 |

原生版本仍由绑定的 Mineflayer 负责。版本扩充以表中的正式版和协议号为准。

26.4 和 26.4.1 使用不同的协议号，均可独立连接。快照及预发布版本目前不在兼容范围内。

## 安装

```bash
npm install @whale-craft/mineflayer-beyond@0.1.0
```

npm 会安装绑定的 Mineflayer、数据包和其他依赖。数据包包含 Java 版本协议定义及所需静态数据。

## 快速使用

使用插件提供的 `createBot()`，兼容层会自动初始化。

```js
const beyond = require('@whale-craft/mineflayer-beyond')

const bot = beyond.createBot({
  host: '127.0.0.1',
  port: 25565,
  username: 'BeyondBot',
  auth: 'offline',
  version: '26.4.1'
})

bot.on('beyond:ready', info => console.log(info))
bot.once('spawn', () => console.log('Bot 已进入游戏', bot.version))
bot.on('error', console.error)
```

设置 `version: false` 可自动探测服务端协议。上例使用本地离线服务器的身份验证方式，新版 Microsoft 账号在线登录目前仍需真实账号验证。

现有 Mineflayer 项目也可以采用手动初始化方式。

```js
const beyond = require('@whale-craft/mineflayer-beyond')
beyond.install()

const mineflayer = require('mineflayer')
const bot = mineflayer.createBot({
  host: '127.0.0.1',
  port: 25565,
  username: 'BeyondBot',
  auth: 'offline',
  version: false,
  plugins: { beyond }
})
```

请在首次 `mineflayer.createBot()` 之前调用 `beyond.install()`。通过 `plugins: { beyond }` 可以接收版本兼容事件。

### API

| API | 说明 |
| --- | --- |
| `install(options?)` | 初始化兼容层，返回依赖检查、数据包、版本上限及自检结果。重复调用返回同一份报告。 |
| `createBot(options?)` | 自动初始化并调用 Mineflayer 的 Bot 创建接口。 |
| `versions()` | 返回本插件扩充的 Minecraft Java 版本列表。 |
| `supportedMineflayerVersions` | 当前绑定的 Mineflayer 版本数组。 |
| `normalizeVersion(version)` | 按已知数据包归一化 Minecraft 版本名。 |
| `plugin(bot, options?)` | Mineflayer 插件入口，也可直接使用默认导出的函数。 |

插件提供两个版本兼容事件。

| 事件 | 内容 |
| --- | --- |
| `beyond:ready` | 扩充版本的数据已匹配，包含 `minecraftVersion`、`protocolVersion`、`dataVersion`、`baseVersion` 和 `nativeTypes`。 |
| `beyond:error` | 协议号与数据包不一致时触发，错误码为 `BEYOND_PROTOCOL_MISMATCH`。 |

`26.4.1` 是具有独立协议号的已知版本，会原样保留。对于只有单一已知协议号的扩充大版本，例如 26.3，封装会将 `26.3.1` 这类未单独收录的小版本号归一化为 `26.3`。实际可连接性仍取决于服务端协议。

## 兼容层实现

- **版本注册**：为 minecraft-data 注册版本数据与协议号索引，刷新 Mineflayer 的版本支持上限和加载器。
- **26.2**：适配实体动作标准名称，修复鞘翅起飞请求的动作编码。
- **26.3 及以上**：适配分段实体移动、绝对位置同步、传送确认、玩家动作编号、挥手和光照掩码。
- **26.4.x**：支持 X25519 登录密钥交换、延迟启用加密与压缩、`entityDeltaV2`、`nullableVarInt`、64 位 VarLong、逐方块 biome、新窗口布局、世界时钟及带组件的物品交互。
- **26.4.1**：注册独立协议版本及对应的数据包布局。

底层适配在运行时完成，支持通过普通 npm 包使用。

## 验证

0.1.0 已通过 32 项插件自动化测试，并与数据包的 12 项测试联合验证。

- 使用假服务器回归 26.1、26.2、26.3、26.4 和 26.4.1 的登录及协议交互。
- 使用本地原版 26.4、26.4.1 服务器验证登录、区块读取、移动、放置、挖掘和带组件的库存交互。
- 26.4.1 生存模式挖掘取消与完成操作已通过实服验证。
- 新版密钥交换、完整性摘要和双向加密与官方 Java 实现交叉验证通过。

实际玩法及第三方 Mineflayer 插件的兼容情况需结合使用场景验证。

## 本地开发

将两个仓库检出到同一父目录。

```text
workspace/
  mc-data-beyond/
  mineflayer-beyond/
```

在 `mineflayer-beyond` 目录运行：

```bash
npm install --no-save --package-lock=false ../mc-data-beyond
npm test
npm run selfcheck
```

该安装方式使用兄弟仓库的数据供联调，正式包的依赖版本仍为 `0.1.0`。

连接测试服务器：

```bash
npm run live-check -- 127.0.0.1 25565 BeyondBot offline
```

## CI 与 npm 发布

`.github/workflows/ci.yml` 在更新 master、Pull Request 或手动运行时测试 Linux / Windows 和 Node.js 22 / 24。CI 会检出数据包仓库并进行联合测试，可通过仓库变量 `MC_DATA_REF` 指定数据包 Git ref。

首次发布流程：

1. 为两个 GitHub 仓库配置具备 `@whale-craft` scope 发布权限的 npm granular access token，保存为 Actions Secret `NPM_TOKEN`。
2. 发布 `@whale-craft/mc-data-beyond@0.1.0`。
3. 确认 `npm view @whale-craft/mc-data-beyond@0.1.0 version` 返回 `0.1.0`。
4. 提交并推送插件源码，创建与包版本一致的发布 tag。

```bash
git tag v0.1.0
git push origin v0.1.0
```

`publish.yml` 会验证 tag、依赖、测试、自检及 npm tarball 在干净目录的实际安装情况，成功后发布已验证的包。稳定版本使用 `latest`，预发布版本使用 `next`。

包创建后可配置 npm Trusted Publisher 使用 OIDC 认证。GitHub 组织为 `whale-craft-dev`，仓库为 `mineflayer-beyond`，Workflow filename 为 `publish.yml`。配置生效后即可移除发布 token。详见 [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)。

版本变更记录见 [CHANGELOG.md](CHANGELOG.md)。

## AI 使用声明

本项目大量代码由 AI 生成。作者不保证代码的安全性与可靠性，也不对人工审查作出任何承诺。使用或衍生开发即表示你已知情并自行承担相关风险，同时遵守项目许可证与贡献指南。

项目作者不对使用本项目代码产生的安全问题或其他问题负责，只是接受相关反馈，并在能力范围内优化和修复，不承诺响应时间或修复结果。但是，有意制造漏洞、注入后门甚至实施攻击的情况，不适用此条免责。

项目积极接受人工编写和 AI 生成等各种形式的贡献，同时保留视具体情况接受或拒绝贡献的权利。我们坚决反对人身攻击、歧视、骚扰，以及因开发方式不同而进行的极端批判。是否使用 AI，不应成为攻击他人的理由。

在适用法律允许的范围内，项目按具体开源许可证发布。贡献者提交内容即确认其有权按该项目许可证发布相关内容。AI 生成内容的可版权性因法域而异，本项目不对其版权归属作额外保证。特殊情况另行说明。

### AI 模型与工具

我们在此统一公示开发过程中使用的 AI 模型与相关工具。我们没有在代码注释、提交信息中，或按贡献者、子模块逐一标注相关信息的承诺和要求。

由于模型具体版本可能未知、开发工具版本不固定，也可能频繁更换或短期使用某些模型和工具，公示信息不能保证完全准确、毫无遗漏，恕不另行声明。

贡献者提交的更改达到一定规模时，需要更新此处信息，声明自己新使用的模型和工具。较小更改无需专门声明，以保证信息的纯净性和精简性。

**模型：**

- DeepSeek V4.1 Flash
- GPT-6.2 Sol

**工具：**

- DeepSeek Harness
- Codex

（最后更新：2026.12.23）

## 许可与致谢

本项目采用 [MIT 许可证](LICENSE)。

数据包来源与校验信息见 [mc-data-beyond](https://github.com/whale-craft-dev/mc-data-beyond)。新版兼容实现参考 PrismarineJS 社区的 [node-minecraft-protocol #1561](https://github.com/PrismarineJS/node-minecraft-protocol/pull/1561)、[mineflayer #4263](https://github.com/PrismarineJS/mineflayer/pull/4263) 和 [prismarine-chunk #353](https://github.com/PrismarineJS/prismarine-chunk/pull/353)。物品组件哈希工具的来源与许可见 [NOTICE](lib/item-hash/NOTICE.md)。
