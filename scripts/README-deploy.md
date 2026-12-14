# Next 站点部署

参见 [管理器部署说明](../README.md#部署) 和 [Nginx 配置](../deploy/epnext.nginx)。

执行 `npm ci` 和 `npm run test:fixtures` 准备依赖，再运行 `npm run deploy`。入口与哈希资源分开同步。`public/ffmpeg` 由 postinstall 从 vendor 生成，构建后两套 wasm 必须均可通过同源 URL 访问。

验收时直接打开 `/docs/firmware`、`/app`、`/pair` 和 `/materials/share?embed=1`，刷新检查路由回退。通过应用管理页读取在线列表并下载检查一个包。软件源与素材清单需在 Next 来源下都可读。避免将实际设备票据或无线密码用作测试数据。
