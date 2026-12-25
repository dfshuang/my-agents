# 为 Claude Code 增加 HTTPS 网关，保留当前首选和显式选模

- 2026-12-25 · 本机配置调整，已验证。面板 0.22.0，Claude Code 2.1.358。
- 检索了 `proxy-router`、`modelMap`、`ANTHROPIC_BASE_URL` 和账号路由。[原生代理发现](2026-12-24-native-proxy-discovery.md)适用于已在工具中配置的上游。本次终端已经连接面板，新增账号使用独立凭据。

## 现象与根因

新网关支持 Messages，模型目录中没有终端原来的默认模型 ID。只切换服务地址会继续发送旧名称。用通配符固定全部请求又会覆盖用户显式选择的模型。[模型映射](../../../proxy-router.js)还会按子串匹配，目录里有个更长的模型名包含这个旧名称。

## 处置与边界

1. 备份本机路由和客户端设置。通过面板添加单独的 Bearer 代理账号，保留原有账号、手动首选、备用顺序和会话绑定。新账号排在已有账号之后，可作为备用。
2. 读取新账号的模型目录。设置账号首选模型，将终端旧默认名称及主模型别名映射到该模型，另设 Haiku 映射。为包含旧名称的目录项保留同名精确映射，不设置通配符。使用[账号级偏好](../../../core/account-pool.js)，不改终端或其他账号的默认模型。
3. 路由依据请求携带的模型名。主请求和快速请求若发出同一个名称，仅靠模型映射无法区分用途。上游自身的降级策略继续生效。
4. 回退时先核对最新选择和会话绑定，移走对新增账号的依赖，清除该账号偏好并移除账号。不要用旧备份覆盖期间新增的绑定。

## 回归与防复发

- 通过面板的账号检查读到 22 个模型。仅为一次隔离的 CLI 进程指定新账号，保留客户端默认模型。用[状态栏](../../../core/proxy-observation.js)核对同一会话的实际账号、发出模型和上游返回模型。另指定同一账号发送 Haiku 别名请求。两次均首试 HTTP 200，流正常结束，返回模型分别符合两条映射。原有账号和绑定保持一致，终端文件逐字节相同。
- 运行 `node --test --test-concurrency=3 tests/{harness-providers,account-pool,account-transport,proxy-router,codex-relay,relay-registration,deepseek,remote-cli,claude-cli,proxy-observation,proxy-process,project-docs}.test.js`，187 项通过。`python3 -B tests/proxy-statusline.test.py` 的 6 项检查和 `npm run test:engines -- claude` 的回环启动、流式输出、带历史续接均通过。
- 未触发真实限流、排队降级或跨机转发。
