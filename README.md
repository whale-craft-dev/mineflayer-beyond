# @whale-craft/mineflayer-beyond

不改 `mineflayer` 一行源码，用**运行时插件**把它还不认识的 Minecraft 版本接进来。

配套数据包：[`@whale-craft/mc-data-beyond`](https://github.com/whale-craft-dev/mc-data-beyond)。本插件只负责「怎么接」，数据在那边，两者的发版节奏互不牵连。

## 它解决什么问题

`mineflayer` 能不能连一个版本，取决于三层：

1. `lib/version.js` 的 `testedVersions` —— 决定 `loader.js` 会不会在连上后直接拒绝；
2. `minecraft-data` 里有没有该版本的数据（`protocol.json` / `version.json`）；
3. `prismarine-chunk` / `prismarine-physics` 这类按版本名查表的依赖。

上游的节奏是：新版本先出快照，再出正式版，然后才轮到 PrismarineJS 合并数据、发 npm。等它跟上，通常已经过去几周。改 `mineflayer` 源码（fork / patch-package）能解决，但代价是每次升级都要 rebase 一遍补丁。

这个插件的思路是：**这三层全是运行时状态，不是编译期常量**，所以在 `createBot` 之前把内存里的表补齐就行。

## 用法

```js
const beyond = require('@whale-craft/mineflayer-beyond')

beyond.install()   // 必须在 createBot 之前；幂等

const bot = require('mineflayer').createBot({
  host: 'example.com',
  port: 25565,
  username: 'Bot',
  version: false   // 让它按服务器实际协议号自动探测
})
```

或者直接用封装（自动 `install()` 并挂上插件）：

```js
const bot = require('@whale-craft/mineflayer-beyond').createBot({ host, port, username })
```

手动当普通插件用也可以。它负责核对协议号、安装移动包兼容逻辑并抛事件，版本闸门由 `install()` 处理。

```js
bot.loadPlugin(beyond)          // 或者 createBot({ plugins: { beyond } })
bot.on('beyond:ready', info => console.log(info))
```

### 事件

| 事件 | 时机 | 内容 |
| --- | --- | --- |
| `beyond:ready` | 版本确定且数据对得上 | `{ minecraftVersion, protocolVersion, dataVersion, baseVersion }` |
| `beyond:error` | 协议号对不上 | `Error`，`code = BEYOND_PROTOCOL_MISMATCH` |

## 它到底改了什么

`install()` 在进程内注册数据和兼容逻辑，**不写 `node_modules`、不改任何文件**：

| 目标 | 做法 | 为什么必须这样 |
| --- | --- | --- |
| `minecraft-data` | 往 `data.js` 的导出表、`versionsByMinecraftVersion`、`postNettyVersionsByProtocolVersion`、`protocolVersions`、`supportedVersions` 里注册新版本 | 它没有官方扩展 API；`index.js` 和我们 require 到的是同一个 `data.js` 实例 |
| `mineflayer` 版本闸门 | 改 `lib/version.js` 的导出，丢掉 `lib/loader.js` 的模块缓存重新 require，再把新 loader 的能力写回 `index.js` 的导出对象 | `loader.js` 在加载时把 `latestSupportedVersion` 解构成了闭包常量，事后改 `version.js` 没用；而 `index.js` 只是 `module.exports = require('./lib/loader.js')` |
| `prismarine-chunk` | 替换模块导出：新版本走基线实现（`1.18` 的 chunk 实现完全不读版本号） | 实现表是模块私有的，只能从导出层绕 |
| `prismarine-physics` | 把新版本名追加到基线版本所在的所有特性列表 | 它的判定是 `versions.includes(majorVersion)`，精确匹配 |
| `minecraft-protocol` 原生类型 | 26.3 用到的 `entityDelta`（新的分级实体移动编码）在 1.68.0 里还没有，插件的 `lib/native-types/` 在运行时把它注册进 nmp 的 datatypes | 协议 JSON 里写的是 `"entityDelta": "native"`，不补就 `ctx.entityDelta is not a function` |

26.3 的实体移动包把位移包成了 `move: { dX, dY, dZ, onGround, steps }`，兼容层会在 `client.emit` 前提供累计位移。`sync_entity_position` 支持线性位置和分段路径，分段路径采用最终绝对坐标，并保留已有实体速度。`teleport_confirm` 回传每次传送对应的绝对坐标和旋转，适配新版 mineflayer 延迟到下一 tick 的确认机制。两种 `createBot` 调用方式都会安装该兼容层。

26.2 的 `entity_action` 动作名称由数据包统一为 mineflayer 4.39.1 使用的标准名称，修复鞘翅起飞等动作。

26.4.x 采用独立的完整注册表和方块数据，并增加了以下运行时适配。

- 新的 X25519 登录密钥交换及延迟启用加密、压缩，使用 `lib/login-26.4.js`。
- `entityDeltaV2`、`nullableVarInt`、64 位 VarLong，以及 26.3 起的玩家动作和传送确认变化。
- 小端光照掩码、逐方块 biome、新窗口编号和带组件物品的哈希点击。
- 26.4.1 的独立协议号和 gamerule 请求结构。

这也是为什么它必须**锁定依赖版本**（见下）。

## 本地开发（两个仓库并排）

本插件依赖 `@whale-craft/mc-data-beyond`，早期两个仓并排放：

```
workspace/
  mc-data-beyond/
  mineflayer-beyond/
```

`package.json` 锁定 npm 上的数据包版本 `0.1.0`。联调两个仓库时，在本仓库运行以下命令即可使用兄弟目录的开发版本，包清单仍保留正式版本号。

```bash
npm install --no-save --package-lock=false ../mc-data-beyond
```

数据包正式发布后，普通的 `npm install` 会安装 npm 上的锁定版本。

## GitHub CI 与 npm 发布

`ci.yml` 在 master 更新、Pull Request 或手动触发时，使用 Linux / Windows 和 Node.js 22 / 24 测试两个仓库、执行运行时自检并预览 npm 包内容。数据包默认检出 `whale-craft-dev/mc-data-beyond` 的 master，可通过仓库变量 `MC_DATA_REF` 指定其他分支或 tag。

`publish.yml` 在推送 `v*` tag 时触发（也可选择 tag 手动运行）。它核对 tag 与 `package.json` 的版本，确认依赖的数据包已在 npm 发布，再通过测试、自检和干净目录的 tarball 安装验证。独立的发布任务上传已验证的包，稳定版本使用 `latest`，预发布版本使用 `next`。

首次发布两个包时，按以下顺序操作。

1. 配置 npm `@whale-craft` scope 的发布权限，在两个 GitHub 仓库的 Actions Secrets 中添加有发布权限且允许 CI 使用的 granular token `NPM_TOKEN`。
2. 提交并推送 `mc-data-beyond` 的源码及工作流，推送与该包版本匹配的 tag，例如 `v0.1.0`。
3. 确认 `npm view @whale-craft/mc-data-beyond@0.1.0 version` 返回 `0.1.0`。
4. 提交并推送 `mineflayer-beyond`，确认 `dependencies.@whale-craft/mc-data-beyond` 指向已发布版本，再推送插件自身的版本 tag。

每个仓库推送其 release tag 的示例（执行前先提交对应版本的代码）：

```bash
git tag v0.1.0
git push origin v0.1.0
```

后续发布可在 npm 包设置的 Trusted Publisher 中配置 GitHub Actions，组织为 `whale-craft-dev`，Repository 为对应仓库名，Workflow filename 为 `publish.yml`，允许 `npm publish`。工作流已声明 OIDC 权限，配置生效后移除 `NPM_TOKEN` 即可使用无长期 token 的发布认证。参见 [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)。

## 版本锁定

发布包的 `peerDependencies` 精确声明以下依赖组合。npm 默认会安装这些版本，`install()` 会再次核对实际解析到的依赖：

```js
mineflayer 4.39.1 · minecraft-data 3.119.0 · minecraft-protocol 1.68.0
prismarine-chunk 1.41.0 · prismarine-physics 1.11.1 · prismarine-registry 1.12.0
prismarine-item 1.18.0 · prismarine-windows 2.10.0 · protodef 1.19.0
```

任何一项不符，`install()` 直接抛 `BEYOND_PINNED_VERSION`，并告诉你该装什么。原因是上面的补丁依赖这些包的**内部结构**，版本漂了可能静默失效 —— 与其连上去才炸，不如启动时炸。

临时试验可以 `BEYOND_ALLOW_UNPINNED=1` 跳过检查（只警告），后果自负。

## 当前支持的版本

| MC | 协议号 | 数据基线 | 来源 |
| --- | --- | --- | --- |
| 26.2 | 776 | 26.1 | `minecraft-data@pc_26_2` |
| 26.3 | 777 | 26.1 | `suisarbre/minecraft-data@port-26.3`（PR #1345）+ 运行时补 `entityDelta` |
| 26.4 | 778 | 26.4 独立数据 | `VolmitSoftware/minecraft-data@multiplexor-26.4`（PR #1359） |
| 26.4.1 | 779 | 26.4 | 官方 26.4.1 数据生成器报告核对，修正独立协议 |

`26.1` 及更早由上游原生支持。26.2、26.3 曾通过原版服务端登录和区块测试。26.4、26.4.1 均已在本地原版离线服务器验证登录、区块、移动、放置、挖掘和带组件的库存交互。在线账号认证仍需实服验证。

快照版本（如 `26.4-snapshot-7`）暂不支持：协议号是 `1073742xxx`，每两周变一次，没有稳定的数据来源。

## 小版本

26.3.1 这类补丁版本通常沿用 26.3 的协议号。自动探测（`version: false`）按协议号反查，所以服务器是 26.3.1 也会被识别成 26.3 并正常连接；显式传 `version: '26.3.1'` 时，`createBot` 会自动折成 `26.3`。

26.4.1 的协议号为 779，26.4 为 778。显式传入 `26.4.1` 和自动探测都会选择 779。已有多个不同协议号的 major 版本下，未知补丁号保留原值。

## 测试

```bash
npm test          # 版本锁定、数据注册、原生类型、小版本、登录、实体移动和动作
npm run selfcheck # 只验补丁和数据，不连服务器
npm run live-check -- <host> <port> [username] [auth]
```

假服务器用 `minecraft-protocol` 起一个只做「登录 + 位置 + 血量 + 时间」的最小服务，验证的是**真实协议编解码**：自动探测 → `connect_allowed` → `inject_allowed` → `spawn` → 时间包解析。

## 边界

- 新版本协议的结构或行为差异需要针对具体版本编写兼容层。真实服务器验证覆盖登录、区块和常用交互，完整玩法与插件组合仍需按使用场景测试。
- `install()` 必须在 `createBot` 之前。已经创建过的 bot 不受影响。
- 依赖锁的是**整棵树的版本**，不是 semver 范围；升级 `mineflayer` 要等本插件跟进。
- 数据包只覆盖正式版。26.2 / 26.3 复用 26.1 静态数据，26.4 使用完整独立数据，26.4.1 复用 26.4 静态数据。

## 许可

MIT。协议数据来自 [PrismarineJS/minecraft-data](https://github.com/PrismarineJS/minecraft-data)（MIT），详见 `@whale-craft/mc-data-beyond` 的说明。

26.4 兼容逻辑参考 [node-minecraft-protocol #1561](https://github.com/PrismarineJS/node-minecraft-protocol/pull/1561)、[mineflayer #4263](https://github.com/PrismarineJS/mineflayer/pull/4263)、[prismarine-chunk #353](https://github.com/PrismarineJS/prismarine-chunk/pull/353)。物品组件哈希工具来自 [prismarine-item #193](https://github.com/PrismarineJS/prismarine-item/pull/193)，详见 `lib/item-hash/NOTICE.md`。

