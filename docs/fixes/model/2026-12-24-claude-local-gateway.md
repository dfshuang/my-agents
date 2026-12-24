# Claude Code 直连本机网关，终端请求绕过面板账号选择

- 2026-12-24 · 本机配置调整，已验证。适用于面板 0.22.0 和 Claude Code 2.1.358。
- 检索了 `ANTHROPIC_BASE_URL`、`panel-proxy`、`proxy-router` 和本机网关。[自定义模型窗口](2026-12-22-claude-proxy-context-window.md)涉及模型名和客户端容量。本次在发起请求前就能从代理连接状态确认入口不同。

## 现象与根因

独立终端的地址和凭据都指向本机兼容网关。面板代理已运行且选中了其他账号，`GET /api/proxy` 却显示 `connected=false`、`canImport=true`。终端直接请求网关，无法跟随面板切换账号。

## 处置与边界

1. 在本机私有目录备份客户端设置、网关配置工具的托管记录和面板路由。核对网关监听进程、认证方式和模型目录，排除代理指向自身。
2. 通过[账号接口](../../../server.js)添加网关，先指定新账号验证请求，再设置该账号首选模型和手动路由。目录中的长窗口后缀和终端发送的无后缀名称分别验证。仅映射客户端别名，保留显式选模。[手动路由](../../../proxy-router.js)仍可使用已启用的备用账号，其他共用默认路由的客户端也会跟随。
3. 终端只更换入口和认证令牌。网关工具发现这两项偏离直连配置。在隔离目录复测时，自定义接入默认只保留一个模型，直接替换整个模型菜单会被拒绝。逐个传入附加模型、标签及原有参数，再用工具登记自定义接入。核对登记前后客户端设置逐字节相同，托管检查恢复一致。
4. 回退时比对最新配置，恢复原入口及其配套凭据和托管记录，切回原首选账号。确认无依赖后再移除新增账号。保留期间新增的会话绑定和无关配置。

## 回归与防复发

- 账号检查返回 13 项，终端菜单保留原有 12 项。新终端分别使用默认和另一显式模型，核对同一会话的[状态栏请求记录](../../../core/proxy-observation.js)、实际路由及响应模型。两次都首试命中新网关，HTTP 200 且流正常结束。复测自动选模和客户端默认别名成功。
- 在运行版本执行 `node --test --test-concurrency=2 tests/{chat-stream,claude-cli,claude-native-session,engine-conformance,remote-cli,remote-node,remote-routing,session-manager,session-list,codex-bridge,codex-relay,proxy-router,proxy-observation,proxy-process,codex-progress,account-pool,project-docs}.test.js`，319 项通过。另运行 `python3 -B tests/proxy-statusline.test.py`，6 项通过。运行 `npm run test:engines -- claude` 验证启动、流式响应和带历史续接。
- 本次只调整单机配置。未中断运行中的会话，未模拟网关掉线或凭据轮换。重新执行网关直连向导后需复查终端入口及上游凭据。
