# 齿轮救援

主界面进不去、更新写到一半，或关机后一直按住电源键时，通行证会停在黄色齿轮画面。这块画面同时开着 USB 和蓝牙，用来把固件写回去，或直接启动已经在机内的系统。进入画面会保留个人文件、设置和已装软件。

屏幕是英文。底部写着 `RECOVERY MODE ACTIVE`，中间是黄色齿轮，右上角是 `uopbridge rescue`。

## 什么时候会进入

| 当时发生了什么 | 画面上的 Reason |
| --- | --- |
| 关机，或还没进到主界面时，按住电源键约 5 秒 | `Manual 5s power-key hold [power_key]` |
| 上次无线更新没有写完 | `Interrupted OTA update [ota_pending]` |
| 连续 3 次启动都没有进入主界面 | `Failed APP READY (3x) [boot_failed]`，括号里是累计次数 |
| 电脑或手机主动要求进入 | `Host/client rescue request [command]` |

主界面卡住、系统却已经启动时，第一次按住电源键约 5 秒会先关机。松手后再按住约 5 秒，才会亮起齿轮。正常开机看到开机图就松手，步骤见[开机](/docs/start)。

开着飞行模式时，手机会扫不到这台设备。USB 仍然可以用来恢复。

## 认出这块画面

顶部有芯片、内存容量、BMC 版本、蓝牙名称和 `usb: 1a86:8010`。设过自定义蓝牙名时，蓝牙那一行会带 `(alias)`，手机列表里仍显示这个名字。

底部四行是操作说明：

| 画面上的字 | 你要做的 |
| --- | --- |
| `USB : Plug into PC and run 'epntool flash'` | 用数据线连电脑，按下面的电脑步骤写固件 |
| `BLE : Use Mobile App or run 'epntool pair'` | 用手机管理器，或在电脑上先配对 |
| `Short-press : Confirm BLE rescue pairing` | 手机或电脑要求确认时，15 秒内短按一次电源键 |
| `Hold 2s : Power off device` | 按住电源键约 2 秒关机 |

侧边触摸条在这块画面上不起作用。

Reason 为 `USB FEL injection`、并写着 `Keep the USB cable connected` 时，当前正在用 USB 刷写。数据线留在原来的口上，等手头这次工具走完。

屏幕一直黑、电脑却认出 `1f3a:efe8` 时，设备仍可能处在救援里。继续用下面的电脑步骤。蓝牙若还能扫到带 `[救援]` 的设备，手机步骤同样可用。

## 用手机写回固件

手机打开 [Next 管理器](/app)，进入无线连接。列表里这台设备会标 `[救援]`。

1. 这台手机以前配对过：直接连上。
2. 还没配对过：选中这台设备后，**15 秒内短按一次电源键**再松开。按住不放会关机。主界面此时没有运行，设备上打不开配对二维码。已配对手机的日常步骤见[配对新手机](/docs/pairing)。

连上后打开系统更新，点右上角 **⋮ → 单镜像救援**。齿轮画面上使用单张镜像。整包 ZIP 要等主系统起来、文件服务可用后再装。

从可信的系统 ZIP 里取出对应文件。

| 升级目标 | 选择的文件 |
| --- | --- |
| BMC（含 srgnboot、触控） | `epass_bmc.bin` |
| Linux 启动镜像 | `boot.itb` |
| Linux 根文件系统 | `rootfs.ubi` |
| OpenSBI | `opensbi.itb` |

选 **Wi-Fi** 或 **BLE**，确认来源后再开始。Reason 为 `ota_pending` 时，优先重写同一份 BMC 镜像。写入过程中保持供电，留在管理器里。完成后点「启动新固件」，等主界面出现，再按[USB 连接](/docs/start#用USB连接管理器)回到网页。

## 用电脑写回或直接开机

齿轮画面请用配套的 `epntool`，数据线一直插在同一口。网页[系统更新](/docs/firmware)要等设备回到「管理 APP」后再做。

只想启动机内已有的系统、不改固件时，只连接这一台处于齿轮或 FEL 的设备，在任意目录执行：

```sh
epntool boot --via usb
```

同一 USB 口重新变成普通模式，就说明已经离开救援。连续三次都进不了主界面时，先写回固件再开机。

要写入当前构建好的系统时，在构建目录先看写入范围，再去掉 `--dry-run`：

```sh
cd buildroot-next
. output/host/environment-setup
epntool flash --dry-run
epntool flash
```

`epntool rescue` 与 `epntool flash` 相同。工具会使用已经在跑的 USB 桥。写完后，这个口应重新出现为普通 USB 模式。需要核对内容时，等设备回到「管理 APP」，再按[系统更新](/docs/firmware)里的回读步骤，或执行 `epntool verify`。

这台电脑第一次走蓝牙时，先配对。工具提示齿轮救援后，15 秒内短按一次电源键：

```sh
epntool pair
epntool ota-ble
```

BMC 分帧更新中断、已经回到齿轮画面时：

```sh
epntool ota-ble --bmc --no-boot --no-rootfs
```

刷写过程中若停在 FEL 或 DFU，保持供电，按[更新中断处理](/docs/firmware#写完还没通过验证)继续。同一次写入不要再开第二个工具。

## 关机

在齿轮画面上按住电源键约 **2 秒** 即可关机。纯电池供电、没有蓝牙连接、没有正在进行的更新和 USB 维护时，约 **10 分钟**后会自己关机，避免齿轮一直亮着耗电。

## 还是起不来

先记下 Reason 那一行和失败次数，再关机或重试。

- **网页更新停在 FEL、DFU 或这块画面**。见[写完还没通过验证](/docs/firmware#写完还没通过验证)。BMC 正在写入时不要拔线。
- **电脑只看到充电**。换一根能传数据的线。齿轮画面对应的设备名是 `ePass Web Bridge`，FEL 是 `1f3a:efe8`。模式对照见[更新时选哪个 USB 设备](/docs/firmware#更新时选哪个USB设备)。
- **手机列表是空的**。先关掉飞行模式，打开手机蓝牙，站在设备旁边再扫。仍没有时改用 USB。
- **短按没有配上**。确认窗口只有 15 秒。回到手机或重新执行 `epntool pair`，看到提示后再按电源键。
