# ePass Next 网页管理器

[管理器](https://epnext.iccmc.cc/) · [操作指南](https://epnext.iccmc.cc/docs) · [手机 App](https://epnext.iccmc.cc/app)

从 devman_web 分叉，沿用 Vue 3、TypeScript、Vuetify、素材编辑器、EPAS 传输与文件浏览器。管理对象为 srgncity / riscv64 的 ePass Next。设备连接只使用 WebUSB。应用源和在线素材库通过 HTTPS 读取公开文件，不向软件源发送设备凭据。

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

浏览器访问 localhost 或 HTTPS。生产站点提供 COOP、COEP 头供多线程 ffmpeg 使用。更改部署域名时同时检查配对链接、Android 清单、epntool 配对解析器与软件源响应头。

## 代码入口

- `src/device` 实现系统包、应用、设置、干员和擦身协议。`src/usb` 保证 EPAS 帧请求串行化。`epnbmc ble` 是 Linux 通过本地驱动调用 BMC 的命令，网页无需蓝牙权限。
- `src/manual/NN-topic.md` 是随站点打包的可信文档。文档使用一级标题作为目录名，文件名前两位决定顺序，`/docs/topic` 支持直达。只渲染仓库中的 Markdown。
- `/app` 供管理 APP 和快速上手扫码；`/pair#v=1&mode=…` 处理 ap、sta 和 ble。配对参数在 Vue Router 初始化前移出地址栏，不写入持久存储。网页不代手机加入热点。未配置正式移动端下载和签名关联。
- `/materials/share?embed=1` 是 Android 素材库内嵌入口，使用 epmanifest 的独立新旧清单和相对预览路径。
- `src/components/FlashSession.vue` 负责 USB 切换、重连和校验。`src/device/bmc.ts` 验证 BMC 结构、活动槽、开机图双区记录和启动结果。`src/device/esp.ts` 负责 ESP32-C3 下载协议，使用 Espressif [esp-flasher-stub v1.0.0](https://github.com/espressif/esp-flasher-stub/releases/tag/v1.0.0) 的 C3 内存程序。MIT 许可随站点提供。
- [系统更新](/system) 支持系统 ZIP 和单个 BMC 应用 bin。仅更新用户勾选的 NAND 分区、BMC 应用槽和开机图，保留 ESP 引导、分区表、OTA 元数据及 NVS。[开机图](/studio) 可以读取当前状态、制作和写入图片、恢复设备默认图。

## 共用桥镜像

在已配置本地源码的 Buildroot 中执行 `make uopbridge-rebuild`，取得 `output/images/uopbridge/bridge-srgncity.bin`。Vite 直接读取 CLI 的这份文件与同目录树的 `u-boot.itb`。默认镜像目录为 `~/epass/eprv/buildroot-next/output/images`，可用 `EPASS_IMAGES` 指向同一版本的镜像目录。维护引导需要支持 `mstmfinish` 和 `EPASS-DFU-NEXT`。首次引入新的 U-Boot 补丁时需让 Buildroot 重新应用补丁并生成发布清单。

网页通过 FEL 核对 D1s 的芯片标识。独立刷 BMC 或 Logo 直接从共享桥偏移 20 启动，混合更新将桥预装到 DDR，信箱标志位 4 和 5 分别选择直接交桥及 WebUSB。CLI 通过偏移 0 或不设置位 5 的 DFU 入口使用原来的 CDC 和 SWIO。WebUSB 模式使用带本板序列号的 vendor bulk 接口，不使用串口控制线。仅刷 NAND 时通过位 3 请求冷启动，写完回到 APP 后通过 `epnbmc hash` 校验。

`firmware/sid.S` 是独立的 D1s 识别代码，需重建时运行 `bash scripts/build-sid.sh "$BUILDROOT"`。上线后，静态资源中的桥带内容哈希文件名，内容可与 CLI 的单一产物直接 `cmp`。

## 部署

`npm run deploy` 执行测试和构建，先同步带哈希的资源，最后替换入口并比对线上首页。默认使用现有部署主机的 `/var/www/epnext/`，可用 `DEPLOY_HOST` 指定 SSH 目标。不会覆盖旧管理器或发布独立的固件、APK 和软件源。

站点配置见 [epnext.nginx](deploy/epnext.nginx)。公开的 epmanifest 允许匿名跨域 GET、HEAD、OPTIONS，请求范围包含 Range，预检返回 204。跨源隔离下还需要 `Cross-Origin-Resource-Policy: cross-origin`。epflash 的来源白名单包含 `https://epnext.iccmc.cc`。

## 来源

头图由 ePass Next 机械工程的整机装配、实际丝印和快速上手的播放画面合成。字体来自配套移动管理器，许可证在 `public/licenses/`。预设徽章与板端使用同一份图案。U-Boot 和所用依赖、第三方图片分别适用各自的许可。
