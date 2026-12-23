# 更新日志

## 0.1.1

- 修复 npm 包中 `package.json` 的 UTF-8 BOM，保证可由严格 JSON 解析器读取。
- 将 MC Data Beyond 精确依赖更新至修复编码问题的 `0.1.1`，继续绑定 Mineflayer `4.39.1`，扩充的 Minecraft 版本仍为 26.2、26.3、26.4 和 26.4.1。
- 增加包清单编码回归测试及发布 tarball 的 JSON 校验。

## 0.1.0

首个版本，面向 Minecraft Java 26.4.1。

### 版本绑定

- Mineflayer Beyond `0.1.0`。
- Mineflayer `4.39.1`。
- MC Data Beyond `0.1.0`。
- minecraft-data `3.119.0`，minecraft-protocol `1.68.0`。
- Node.js 22+。

### 新增

- 扩充 Minecraft Java 26.2（776）、26.3（777）、26.4（778）和 26.4.1（779）。
- 支持运行时版本注册、版本上限更新、依赖精确锁定和初始化自检。
- 增加 `install()`、`createBot()`、版本查询与 `beyond:ready`、`beyond:error` 事件。
- 支持服务端协议自动探测及已知版本号归一化。

### 兼容性修复

- 26.2 实体动作标准化，修复鞘翅起飞请求。
- 26.3 分段实体移动、绝对位置同步、传送确认、区块光照掩码和玩家动作编号适配。
- 26.4.x X25519 密钥交换及延迟启用压缩、加密。
- 注册 `entityDelta`、`entityDeltaV2`、`nullableVarInt`，补全 64 位 VarLong 编解码。
- 26.4.x 逐方块 biome、窗口编号、世界时钟、带组件物品的创造模式写入和库存哈希点击适配。
- 保留 26.4.1 的独立协议号，避免将其归一化为 26.4。

### 验证与发布

- 32 项插件自动化测试，与数据包的 12 项测试联合验证。
- 26.4 和 26.4.1 通过原版离线服务器登录、区块、移动、放置、挖掘和库存交互测试。
- 官方 Java 密钥交换交叉验证通过；在线账号认证尚待实服验证。
- 提供 Linux / Windows 多 Node.js 版本 CI、npm 打包安装检查及基于 Git tag 的发布工作流。
