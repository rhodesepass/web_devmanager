# Next 站点部署

参见 [管理器部署说明](../README.md#部署) 和 [Nginx 配置](../deploy/epnext.nginx)。

执行 `npm ci` 和 `npm run test:fixtures` 准备依赖，再运行 `npm run deploy`。入口与哈希资源分开同步。构建后检查 `dist/assets/x265_wasm-*.wasm` 随站点发布，并在素材工作台导出一份带入场视频的 ZIP。

验收时直接打开 `/docs/firmware`、`/app`、`/pair` 和 `/materials/share?embed=1`，刷新检查路由回退。`/docs/firmware` 会在首页右侧打开「系统更新与开机图」（地址变成 `/?manual=firmware`），窄屏则铺满顶栏以下。通过应用管理页读取在线列表并下载检查一个包。软件源与素材清单需在 Next 来源下都可读。避免将实际设备票据或无线密码用作测试数据。
