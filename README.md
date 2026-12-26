# ePass Next 网页管理器

[管理器](https://epnext.iccmc.cc/) · [操作指南](https://epnext.iccmc.cc/docs) · [手机 App](https://epnext.iccmc.cc/app)

从 devman_web 分叉，沿用 Vue 3、TypeScript、Vuetify、素材编辑器、EPAS 传输与文件浏览器。管理对象为 srgncity / riscv64 的 ePass Next。设备连接只使用 WebUSB。应用源和在线素材库通过 HTTPS 读取公开文件，不向软件源发送设备凭据。

## 通行证在线图标

Web 和 Android 共用 [epmanifest 在线图标清单](https://epmanifest.iccmc.cc/eprv/opinfo-icons/manifest.json)。图标与清单在 eprv 工作区的 `opinfo-icons/` 统一维护，独立于网页发布。图像请求需要匿名 CORS，以便在裁剪画布中导出 PNG。

## 开发

使用 Node 20.19 或较新的 LTS 和 npm，生成媒体测试样本时需安装含 libx264 与 libx265 的 ffmpeg。

```sh
npm ci
# 其他构建目录可先 export EPASS_IMAGES=/path/to/buildroot-next/output/images
npm run test:fixtures
npm test
npm run build
npm run dev
```

浏览器访问 localhost 或 HTTPS。更改部署域名时同时检查配对链接、Android 清单、epntool 配对解析器与软件源响应头。

素材工作台固定导出 epconfig v3 和 720×1280、30 或 60 fps 的 H.265 Main MP4。十套通行证按 [配置手册](src/manual/11-epconfig.md) 生成，用包内 PNG 作为徽标。编码在本地 Worker 中运行 [x265-kmp](https://github.com/Enaium/x265-kmp) 的 8 位 x265 WebAssembly 模块，由 [Mediabunny](https://github.com/Vanilagy/mediabunny) 封装 MP4。依赖版本和校验值见 `package-lock.json`，许可证随站点放在 `public/licenses/`。

## 代码入口

- `src/device` 实现系统包、应用、设置、干员和擦身协议。`src/usb` 保证 EPAS 帧请求串行化。`epnbmc ble` 是 Linux 通过本地驱动调用 BMC 的命令，网页无需蓝牙权限。
- 每个文件上传前用 `HELLO` 查询能力。有 `file_put=offset-sha256` 时按偏移发送分块，逐帧确认并提交总长度和 SHA-256。读取本地文件或进度回调中断时尝试取消。WebUSB 超时会重置设备，网页不重发分块或结束请求。旧服务继续使用顺序上传。运行 `npm test -- src/usb/client.test.ts src/device/packages.test.ts` 检查两种协议和软件包暂存。
- 安装到 SD 卡或移除卡上的应用时，使用用户选定应用目录中的 `sdBoot` 和 `sdMount` 核对准备记录。SD 安装包必须暂存在 `/sd/.epass/packages/.jobs/<作业号>/image.eppk`。作业提交前失败时尝试释放暂存，提交后通过原作业号查询。
- `src/manual/` 是随站点打包的可信文档。子目录去掉开头的 `NN-` 后成为右侧面板里的目录树，可以继续嵌套；`NN-topic.md` 用一级标题做篇名，`topic` 仍是 `/docs/topic` 的直达 id。截图放在 `src/manual/screens/`。右上角打开文档，宽屏挤在当前功能页右边，窄屏铺满顶栏以下。搜索在构建时打进页面，不请求服务器。只渲染仓库中的 Markdown。
- `/app` 供管理 APP 和快速上手扫码；`/pair#v=1&mode=…` 处理 ap、sta 和 ble。配对参数在 Vue Router 初始化前移出地址栏，不写入持久存储。Android App Links 通过 `/.well-known/assetlinks.json` 校验证书，网页回落到指定包名的 Intent，安装区链接不带凭据。安装包与版本信息从 [Next Android 清单](https://epmanifest.iccmc.cc/android/manifest.json) 读取。
- `/materials/share` 只读取 [Next 素材清单](https://epmanifest.iccmc.cc/operators/next/manifest.json)，按清单地址解析封面、缩略图和循环预览。Android 原生界面共用此清单。新素材写 epconfig v3。
- `src/components/FlashSession.vue` 负责 USB 切换、重连和校验。`src/device/bmc.ts` 验证 BMC 结构、活动槽、开机图双区记录和启动结果。`src/device/esp.ts` 负责 ESP32-C3 下载协议，使用 Espressif [esp-flasher-stub v1.0.0](https://github.com/espressif/esp-flasher-stub/releases/tag/v1.0.0) 的 C3 内存程序。MIT 许可随站点提供。
- [系统更新](/system) 支持系统 ZIP 和单个 BMC 应用 bin。仅更新用户勾选的 NAND 分区、BMC 应用槽和开机图，保留 ESP 引导、分区表、OTA 元数据及 NVS。[开机图](/studio) 可以读取当前状态、制作和写入图片、恢复设备默认图。
- [首次刷机](/first-flash) 自动下载并校验官方 srgncity 固件，可从原生 FEL 开始。确认后全擦 NAND 和 ESP NOR，重装系统、BMC、型号和开机图。CH32 由 srgnboot 按需更新。[操作和回读](src/manual/03-连接/09-firmware.md#首次刷机)

## 共用桥镜像

在已配置本地源码的 Buildroot 中执行 `make uopbridge-rebuild`，取得 `output/images/uopbridge/bridge-srgncity.bin`。Vite 直接读取 CLI 的这份桥镜像，首级由系统 ZIP 中的 `srgnboot.bin` 提供。构建与部署默认读取同一工作区的 `../buildroot-next/output/images`，可用 `EPASS_IMAGES` 指向同一版本的镜像目录。srgnboot 检查桥的长度和摘要，完成 DFU 后直接进入桥的 WebUSB 模式。

网页通过 FEL 核对 D1s 的芯片标识。独立刷 BMC 或 Logo 直接从共享桥偏移 20 启动，混合更新将桥预装到 DDR，信箱标志位 4 和 5 分别选择直接交桥及 WebUSB。CLI 通过偏移 0 或不设置位 5 的 DFU 入口使用原来的 CDC 和 SWIO。WebUSB 模式使用带本板序列号的 vendor bulk 接口，不使用串口控制线。仅刷 NAND 时通过位 3 请求冷启动，写完回到 APP 后通过 `epnbmc hash` 校验。

`firmware/sid.S` 是独立的 D1s 识别代码，需重建时运行 `bash scripts/build-sid.sh "$BUILDROOT"`。上线后，静态资源中的桥带内容哈希文件名，内容可与 CLI 的单一产物直接 `cmp`。

## 部署

`npm run deploy` 执行测试和构建，先同步带哈希的资源，最后替换入口并比对线上首页。默认使用现有部署主机的 `/var/www/epnext/`，可用 `DEPLOY_HOST` 指定 SSH 目标。不会覆盖旧管理器或发布独立的固件、APK 和软件源。

站点配置见 [epnext.nginx](deploy/epnext.nginx)。公开的 epmanifest 允许匿名跨域 GET、HEAD、OPTIONS，请求范围包含 Range，预检返回 204。跨源隔离下还需要 `Cross-Origin-Resource-Policy: cross-origin`。epflash 的来源白名单包含 `https://epnext.iccmc.cc`。

## 来源

头图由 ePass Next 机械工程的整机装配、实际丝印和快速上手的播放画面合成。字体来自配套移动管理器，许可证在 `public/licenses/`。预设徽章与板端使用同一份图案。srgnboot 和所用依赖、第三方图片分别适用各自的许可。
