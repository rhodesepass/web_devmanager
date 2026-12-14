# 通行证配置速查手册

用 `epconfig.json` 给循环视频叠加姓名、编号和徽标。选一个模板，点预览图可放大，示例可以复制或下载成 JSON。查看某个字段时，在表格上方筛选，或用「目录与搜索」查找它在哪些模板里可用。

1. [素材编辑器](/editor) 的「叠加 UI」可直接选择下面十套模板。需要手动编辑时，解开[导出的 ZIP](/docs/media#制作自己的素材)，打开其中的 `epconfig.json`。
2. 只换样式时，复制示例中的整个 `overlay` 对象。`overlay.type` 选模板，`overlay.options` 填资料。保留原包的视频路径、缩略图和 UUID。
3. 制作独立新素材时，换一个 UUID。完整示例引用同目录的 `loop.mp4` 和 `icon.png`，下载的 JSON 只含配置，需配上自己的文件。
4. 把配置和所有引用的文件压成一个 ZIP，每个包只放一份 `epconfig.json`。在[干员素材](/operators)里导入并发送。

> 使用这十套模板时，`overlay.options` 里只需填正整数 `appear_time`，单位是微秒。其他字段按需填写。填 `300000`，进入循环展示 0.3 秒后开始入场。入场用 3 秒，随后装饰循环播放。切换干员时，已显示的通行证用 0.5 秒退场。打开菜单时动画暂停。模板没有单独设置动画时长、播放速度或坐标的字段。

## 模板对照

前三套各有专用字段。其余七套共用相同的字段名，表中依次列出 `group`、`role`、`code` 和 `tag` 在各模板里的含义。点模板名跳到完整配置。

| 模板与类型 | 主要字段含义 | 默认色 |
| --- | --- | --- |
| [明日方舟](/docs/epconfig#明日方舟)<br>`arknights` | 干员名、编号、条码、两侧竖排装饰 | <span class="color-chip" style="background-color:#000000"></span>`#000000` |
| [碧蓝档案](/docs/epconfig#碧蓝档案)<br>`bluearchive` | 学生姓名、学校、社团、生日和声优 | <span class="color-chip" style="background-color:#72B3FC"></span>`#72B3FC` |
| [终末地](/docs/epconfig#终末地)<br>`endfield` | 干员名、档案编号、台词、信息牌底色 | <span class="color-chip" style="background-color:#FFDF16"></span>`#FFDF16` |
| [BanG Dream!](/docs/epconfig#BanGDream!)<br>`bangdream` | 乐队 · 乐器或分工 · 演出编号 · 舞台或票种 | <span class="color-chip" style="background-color:#FF478C"></span>`#FF478C` |
| [崩坏：星穹铁道](/docs/epconfig#崩坏：星穹铁道)<br>`starrail` | 航线或阵营 · 命途 · 票号或座位号 · 属性 | <span class="color-chip" style="background-color:#83DBEA"></span>`#83DBEA` |
| [魔法少女的魔女审判](/docs/epconfig#魔法少女的魔女审判)<br>`manosaba` | 审判庭或分组 · 魔法或能力 · 档案编号 · 印章短文 | <span class="color-chip" style="background-color:#B32649"></span>`#B32649` |
| [原神](/docs/epconfig#原神)<br>`genshin` | 地区或组织 · 身份 · 图鉴编号 · 元素 | <span class="color-chip" style="background-color:#93E5DB"></span>`#93E5DB` |
| [绝区零](/docs/epconfig#绝区零)<br>`zzz` | 阵营 · 定位 · 录像带编号 · 属性 | <span class="color-chip" style="background-color:#C4FF3D"></span>`#C4FF3D` |
| [鸣潮](/docs/epconfig#鸣潮)<br>`wuwa` | 组织或地区 · 职能 · 频段编号 · 属性 | <span class="color-chip" style="background-color:#7BF4F1"></span>`#7BF4F1` |
| [弹丸论破 V3](/docs/epconfig#弹丸论破V3)<br>`danganronpa_v3` | 班级或分组 · 完整才能称号 · 学号 · 状态 | <span class="color-chip" style="background-color:#FF2084"></span>`#FF2084` |

## 通用设置

表里的点表示对象层级。例如 `loop.file` 对应 `"loop": { "file": "loop.mp4" }`。

- **路径** 相对 `epconfig.json` 写，例如 `marks/team.png`。用 `/` 分隔，避开绝对路径、反斜杠、空路径段、`.` 和 `..`。徽标和图标都由素材包提供，建议用透明 PNG。
- **文字** 容量按 UTF-8 字节数（B）计算，汉字通常占 3 B。这个值是存储上限，长文本还可能受版面宽度限制。
- **尺寸与颜色** 图片框按 360 × 640 逻辑像素标注，720 × 1280 档按两倍绘制。颜色写成 `"#RRGGBB"`。

| 字段与类型 | 用途 | 必填或默认值 |
| --- | --- | --- |
| `version`<small>整数</small> | 素材格式版本。新包写 3。 | **必填** |
| `uuid`<small>字符串</small> | 素材的唯一标识。新建素材时换一个 UUID，更新同一包时保留。 | **必填** |
| `name`<small>字符串 · 39 B</small> | 列表显示名。部分模板也把它当作主名或副标题。 | 目录名 |
| `description`<small>字符串 · 255 B</small> | 素材说明。旧 `image` 包的特定标记会触发碧蓝档案模板。 | (无描述) |
| `screen`<small>字符串</small> | 图片原生尺寸。常用 `360x640`、`720x1280`，解析器也识别 `480x854`。建议明确填写。 | 按本机尺寸 |
| `icon`<small>图片路径</small> | 素材列表缩略图。与卡片里的 `overlay.options.icon` 分开。 | 默认图标 |
| `loop.file`<small>视频路径</small> | 循环视频。`loop` 必须是含 `file` 的对象，示例使用 `loop`.mp4。 | **必填** |
| `intro.enabled`<small>布尔值</small> | 是否播放开场视频。启用后还要填下方两项。 | `false` |
| `intro.file`<small>视频路径</small> | 开场视频文件，例如 `intro.mp4`。 | **启用时必填** |
| `intro.duration`<small>正整数 · µs</small> | 开场视频的实际时长，例 5 秒填 5000000。 | **启用时必填** |
| `transition_in`<small>对象</small> | 切换到该素材的视频转场。 | 省略为 `none` |
| `transition_loop`<small>对象</small> | 从开场视频到循环视频的转场，有开场时使用。 | 省略为 `none` |
| `overlay.type`<small>字符串</small> | 十个模板中选一个，使用小写标识。未提供 overlay 时不叠加通行证。 | **使用时必填** |
| `overlay.options`<small>对象</small> | 对应模板的字段，至少有正数 `appear_time`。 | **使用时必填** |

## 视频转场

下表的字段放在 `transition_in` 或 `transition_loop` 里，省略整个对象时直接切换。通行证的入场由 `overlay.options.appear_time` 触发，与视频转场分别计时。

| 字段与类型 | 用途 | 必填或默认值 |
| --- | --- | --- |
| `type`<small>字符串</small> | `none` 关闭，`fade` 淡入淡出，`move` 平移，`swipe` 扫过。 | **提供转场对象时必填** |
| `options.duration`<small>正整数 · µs</small> | 视频转场中单个阶段的时长。整段转场的耗时取决于阶段数。 | **除 `none` 外必填** |
| `options.background_color`<small>颜色</small> | 过渡底色，写成 `#RRGGBB`。 | 黑色 #000000 |
| `options.image`<small>图片路径</small> | 视频转场用图，可与卡片徽标分开提供。 | 不加图 |

## 明日方舟

`overlay.type` 填 `arknights`，`overlay.options` 共 11 个字段。条码扫描、姓名斜切，展示时右上箭头滚动。

主标题与两侧竖排字优先填英文。留空 `operator_code` 等字段会用默认内容。

```json epconfig
{
  "version": 3,
  "uuid": "01a7e3d6-1e6d-4abc-9182-7a02b9516001",
  "name": "北辰",
  "description": "明日方舟 · 字段示例",
  "screen": "720x1280",
  "icon": "icon.png",
  "loop": {
    "file": "loop.mp4"
  },
  "overlay": {
    "type": "arknights",
    "options": {
      "appear_time": 300000,
      "operator_name": "POLARIS",
      "operator_code": "RI / PL-014",
      "barcode_text": "POLARIS-014",
      "staff_text": "FIELD STAFF",
      "aux_text": "Polar Survey Team\nRhodes Island\nNorth Station",
      "color": "#D69832",
      "top_left_rhodes": "NORTH STATION",
      "top_right_bar_text": "FIELD TEAM"
    }
  }
}
```

| 字段与类型 | 用途 | 必填或默认值 |
| --- | --- | --- |
| `appear_time`<small>正整数 · µs</small> | 进入循环展示后，通行证开始入场前等待的时间。300000 为 0.3 秒。 | **必填** |
| `operator_name`<small>字符串 · 19 B</small> | 左下大标题，使用 Bebas Neue，建议用英文或数字。 | `OPERATOR` |
| `operator_code`<small>字符串 · 39 B</small> | 分隔线之间的编号，入场时短暂滚动解码。 | `ARKNIGHT - UNK0` |
| `barcode_text`<small>字符串 · 39 B</small> | 左侧竖排条码的内容。建议用简短的英文与数字。 | `OPERATOR - ARKNIGHTS` |
| `staff_text`<small>字符串 · 39 B</small> | 编号下面的一行身份或职务。 | `STAFF` |
| `aux_text`<small>字符串 · 255 B</small> | 底部辅助文字，使用 `\n` 换行，建议不超过三行。 | `Operator of Rhodes Island\nUndefined/Rhodes Island\n Hypergryph` |
| `color`<small>颜色</small> | 右下角渐变、扫描线与定位框的主题色。 | <span class="color-chip" style="background-color:#000000"></span>`#000000` |
| `operator_class_icon`<small>图片路径</small> | 左下职业图标，按素材实际尺寸绘制，720p 使用 100×100 PNG。 | 无图 |
| `logo`<small>图片路径</small> | 右下三角渐变区内的标志，720p 距右边与底边各 20 像素，编辑器按 224×112 等比缩小以免左上角被裁切。 | 无图 |
| `top_left_rhodes`<small>字符串 · 39 B</small> | 替换左侧 RHODES 竖向装饰字。建议用拉丁字符。部分已有包使用此字段切换到[终末地](/docs/epconfig#终末地)。 | 默认左侧装饰 |
| `top_right_bar_text`<small>字符串 · 39 B</small> | 覆盖右侧栏的竖排字。第一个空格前的部分加粗。 | 默认右侧装饰 |

[返回模板对照](/docs/epconfig#模板对照)

## 碧蓝档案

`overlay.type` 填 `bluearchive`，`overlay.options` 共 15 个字段。光环带出学生资料，展示时光点沿姓名上方掠过。

**按字段排版** 时省略 `image`，直接填写姓名、学校和社团。**整图模式** 填非空 `image` 路径，图片尺寸与 `screen` 一致。即使路径无效也不会回到字段排版。按 360 × 640 计算，左上资料区为 190 × 264，右侧竖排区从 x = 312 开始，大小为 48 × 508，底部徽标区从 y = 508 开始。

已有包若使用 `overlay.type` 为 `image`，顶层 `description` 等于 `Blue Archive.`、`Blue Archive` 或以 `Blue Archive - ` 开头（含连字符后的空格），也会启用整图模式。

```json epconfig
{
  "version": 3,
  "uuid": "01a7e3d6-1e6d-4abc-9182-7a02b9516002",
  "name": "白石凜",
  "description": "碧蓝档案 · 字段示例",
  "screen": "720x1280",
  "icon": "icon.png",
  "loop": {
    "file": "loop.mp4"
  },
  "overlay": {
    "type": "bluearchive",
    "options": {
      "appear_time": 300000,
      "family_reading": "しらいし",
      "family_name": "白石",
      "given_name": "凜",
      "english_name": "SHIRAISHI RIN",
      "short_name": "RIN",
      "school": "北星学園",
      "club": "ゲーム開発部",
      "birthday": "03.07",
      "cv": "高橋 澪",
      "color": "#72B3FC"
    }
  }
}
```

| 字段与类型 | 用途 | 必填或默认值 |
| --- | --- | --- |
| `appear_time`<small>正整数 · µs</small> | 进入循环展示后，通行证开始入场前等待的时间。300000 为 0.3 秒。 | **必填** |
| `image`<small>图片路径</small> | 整图模式开关。填非空路径后直接使用整张透明图，不再排版以下字段。 | 结构化模式 |
| `family_reading`<small>字符串 · 63 B</small> | 左上小号读音，例如 しらいし。 | 收起 |
| `family_name`<small>字符串 · 63 B</small> | 姓氏，显示在读音下方。 | 收起 |
| `given_name`<small>字符串 · 63 B</small> | 名字。姓和名都不填时使用顶层 `name`。 | 按姓名回退 |
| `english_name`<small>字符串 · 95 B</small> | 右侧竖排全名。最多 32 格，空格也占位置。 | 不显示 |
| `short_name`<small>字符串 · 63 B</small> | 姓名下的小号简称。 | 英文名最后一个词 |
| `school`<small>字符串 · 95 B</small> | 填写学校名称。有校徽时由图案替代。 | 不显示 |
| `club`<small>字符串 · 95 B</small> | 白色斜切标签里的社团名，有社团徽标时仍显示。 | 收起 |
| `birthday`<small>字符串 · 23 B</small> | 原样拼在 BIRTHDAY 后，建议写字符串 03.07。 | 收起 |
| `cv`<small>字符串 · 79 B</small> | 声优姓名，只填名字即可。 | 收起 |
| `color`<small>颜色</small> | 简称方块、校名短线和划入强调色。 | <span class="color-chip" style="background-color:#72B3FC"></span>`#72B3FC` |
| `school_logo`<small>图片路径</small> | 左下校徽，等比放入 80×66。 | 显示 `school` |
| `club_logo`<small>图片路径</small> | 左下偏右的社团徽标，等比放入 112×58。 | 保留 `club` 文字 |
| `logo`<small>图片路径</small> | 右下作品标志，等比放入 132×60。 | 留空 |

[返回模板对照](/docs/epconfig#模板对照)

## 终末地

`overlay.type` 填 `endfield`，`overlay.options` 共 10 个字段。测量刻度和信息牌展开，展示时两侧指示条巡回。

`top_left_rhodes` 和 `top_right_bar_text` 不控制这里的排版。`opaque_panel` 只对终末地生效。

已有 `arknights` 包把 `top_left_rhodes` 填为 `ENDFIELD TALOS-II` 或 `ENDFILED TALOS-II` 时会自动采用此模板，允许末尾有空格或制表符。新包直接写 `endfield`。

```json epconfig
{
  "version": 3,
  "uuid": "01a7e3d6-1e6d-4abc-9182-7a02b9516003",
  "name": "岚川",
  "description": "终末地 · 字段示例",
  "screen": "720x1280",
  "icon": "icon.png",
  "loop": {
    "file": "loop.mp4"
  },
  "overlay": {
    "type": "endfield",
    "options": {
      "appear_time": 300000,
      "operator_name": "LAN CHUAN",
      "operator_code": "岚川",
      "barcode_text": "SURVEY / 014",
      "staff_text": "北站已就绪。",
      "aux_text": "Operator of Talos-II\nSurvey Team",
      "color": "#43DFAB",
      "opaque_panel": true
    }
  }
}
```

| 字段与类型 | 用途 | 必填或默认值 |
| --- | --- | --- |
| `appear_time`<small>正整数 · µs</small> | 进入循环展示后，通行证开始入场前等待的时间。300000 为 0.3 秒。 | **必填** |
| `operator_name`<small>字符串 · 19 B</small> | 信息牌大标题，通常填英文名，中文可用正文字体显示。 | `OPERATOR` |
| `operator_code`<small>字符串 · 39 B</small> | 主标题下的副标题，通常填中文名。 | 顶层 `name` |
| `barcode_text`<small>字符串 · 39 B</small> | OPERATOR / ID 旁的档案编号。按文字绘制。 | 留空 |
| `staff_text`<small>字符串 · 39 B</small> | 信息牌分隔线下方的台词。 | 留空 |
| `aux_text`<small>字符串 · 255 B</small> | 底部辅助文字，最多三个非空行，使用 `\n` 换行。 | `Operator of Talos-II` |
| `color`<small>颜色</small> | 名字旁的色条与底部强调色。省略、无效或纯黑时用黄色。 | <span class="color-chip" style="background-color:#FFDF16"></span>`#FFDF16` |
| `operator_class_icon`<small>图片路径</small> | 信息牌右侧职业图标，等比放入 49×49。 | 无图 |
| `logo`<small>图片路径</small> | 右上阵营标志，等比放入 80×34。 | 无图 |
| `opaque_panel`<small>布尔值</small> | 原片底部已有印刷文字时填 `true`，信息牌文字区使用不透明黑底。 | `false` |

[返回模板对照](/docs/epconfig#模板对照)

## BanG Dream!

`overlay.type` 填 `bangdream`，`overlay.options` 共 13 个字段。黑胶转入，展示时唱片反光和频谱随节奏变化。

编号放在唱片中心，建议使用简短代号。

```json epconfig
{
  "version": 3,
  "uuid": "01a7e3d6-1e6d-4abc-9182-7a02b9516004",
  "name": "月岛 凛",
  "description": "BanG Dream! · 字段示例",
  "screen": "720x1280",
  "icon": "icon.png",
  "loop": {
    "file": "loop.mp4"
  },
  "overlay": {
    "type": "bangdream",
    "options": {
      "appear_time": 300000,
      "name": "月岛 凛",
      "alias": "RIN TSUKISHIMA",
      "group": "NIGHT PARADE",
      "role": "主唱 / VOCAL",
      "code": "LIVE-07",
      "tag": "STAGE A",
      "quote": "再听一次我们的安可吧。",
      "detail": "OPEN 18:00",
      "rating": 4,
      "color": "#FF478C"
    }
  }
}
```

| 字段与类型 | 用途 | 必填或默认值 |
| --- | --- | --- |
| `appear_time`<small>正整数 · µs</small> | 进入循环展示后，通行证开始入场前等待的时间。300000 为 0.3 秒。 | **必填** |
| `name`<small>字符串 · 95 B</small> | 卡片主标题，可与列表名称不同。 | 顶层 `name` |
| `alias`<small>字符串 · 95 B</small> | 英文名、别名或第二标题。 | 留空 |
| `group`<small>字符串 · 95 B</small> | 乐队 | `LIVE SESSION` |
| `role`<small>字符串 · 95 B</small> | 乐器或分工 | 留空 |
| `code`<small>字符串 · 47 B</small> | 演出编号 | `SIDE A` |
| `tag`<small>字符串 · 63 B</small> | 舞台或票种 | `ARTIST` |
| `quote`<small>字符串 · 191 B</small> | 主要台词或短句，单行排版。 | 留空 |
| `detail`<small>字符串 · 159 B</small> | 次级说明、地点或备注，单行排版。 | 留空 |
| `rating`<small>整数 · 0–5</small> | 星芒数量。超出范围回到 0，0 不点亮评级标记。 | `0` |
| `color`<small>颜色</small> | 模板强调色，格式为 `#RRGGBB`。 | <span class="color-chip" style="background-color:#FF478C"></span>`#FF478C` |
| `icon`<small>图片路径</small> | 唱片中心 32×26。只读取当前包。 | 模板装饰 |
| `logo`<small>图片路径</small> | 右上 86×44。只读取当前包。 | 无外部标志 |

[返回模板对照](/docs/epconfig#模板对照)

## 崩坏：星穹铁道

`overlay.type` 填 `starrail`，`overlay.options` 共 13 个字段。车票与副券合拢，展示时光点沿星轨移动。

票号和属性位于副券，长文字适合放在 `quote` 或 `detail`。

```json epconfig
{
  "version": 3,
  "uuid": "01a7e3d6-1e6d-4abc-9182-7a02b9516005",
  "name": "弦月",
  "description": "崩坏：星穹铁道 · 字段示例",
  "screen": "720x1280",
  "icon": "icon.png",
  "loop": {
    "file": "loop.mp4"
  },
  "overlay": {
    "type": "starrail",
    "options": {
      "appear_time": 300000,
      "name": "弦月",
      "alias": "CRESCENT",
      "group": "雾海航线",
      "role": "巡旅",
      "code": "A-047",
      "tag": "冰",
      "quote": "星光会带我们去下一站。",
      "detail": "月台 07   /   静海站",
      "rating": 5,
      "color": "#83DBEA"
    }
  }
}
```

| 字段与类型 | 用途 | 必填或默认值 |
| --- | --- | --- |
| `appear_time`<small>正整数 · µs</small> | 进入循环展示后，通行证开始入场前等待的时间。300000 为 0.3 秒。 | **必填** |
| `name`<small>字符串 · 95 B</small> | 卡片主标题，可与列表名称不同。 | 顶层 `name` |
| `alias`<small>字符串 · 95 B</small> | 英文名、别名或第二标题。 | 留空 |
| `group`<small>字符串 · 95 B</small> | 航线或阵营 | 留空 |
| `role`<small>字符串 · 95 B</small> | 命途 | 留空 |
| `code`<small>字符串 · 47 B</small> | 票号或座位号 | 留空 |
| `tag`<small>字符串 · 63 B</small> | 属性 | 留空 |
| `quote`<small>字符串 · 191 B</small> | 主要台词或短句，单行排版。 | 留空 |
| `detail`<small>字符串 · 159 B</small> | 次级说明、地点或备注，单行排版。 | 留空 |
| `rating`<small>整数 · 0–5</small> | 星芒数量。超出范围回到 0，0 不点亮评级标记。 | `0` |
| `color`<small>颜色</small> | 模板强调色，格式为 `#RRGGBB`。 | <span class="color-chip" style="background-color:#83DBEA"></span>`#83DBEA` |
| `icon`<small>图片路径</small> | 副券上部 32×32。只读取当前包。 | 模板装饰 |
| `logo`<small>图片路径</small> | 上方航线 56×26。只读取当前包。 | 无外部标志 |

[返回模板对照](/docs/epconfig#模板对照)

## 魔法少女的魔女审判

`overlay.type` 填 `manosaba`，`overlay.options` 共 13 个字段。卷宗展开落印，展示时蜡封和书签泛光。

`tag` 印在蜡封中，适合用两到四个汉字。

```json epconfig
{
  "version": 3,
  "uuid": "01a7e3d6-1e6d-4abc-9182-7a02b9516006",
  "name": "雾岛 澪",
  "description": "魔法少女的魔女审判 · 字段示例",
  "screen": "720x1280",
  "icon": "icon.png",
  "loop": {
    "file": "loop.mp4"
  },
  "overlay": {
    "type": "manosaba",
    "options": {
      "appear_time": 300000,
      "name": "雾岛 澪",
      "alias": "MIO KIRISHIMA",
      "group": "第七审判庭",
      "role": "记忆回溯",
      "code": "No. 017",
      "tag": "调查中",
      "quote": "那封信，真的寄出过吗？",
      "detail": "东塔档案室",
      "rating": 0,
      "color": "#B32649"
    }
  }
}
```

| 字段与类型 | 用途 | 必填或默认值 |
| --- | --- | --- |
| `appear_time`<small>正整数 · µs</small> | 进入循环展示后，通行证开始入场前等待的时间。300000 为 0.3 秒。 | **必填** |
| `name`<small>字符串 · 95 B</small> | 卡片主标题，可与列表名称不同。 | 顶层 `name` |
| `alias`<small>字符串 · 95 B</small> | 英文名、别名或第二标题。 | 留空 |
| `group`<small>字符串 · 95 B</small> | 审判庭或分组 | `ARCHIVE` |
| `role`<small>字符串 · 95 B</small> | 魔法或能力 | 留空 |
| `code`<small>字符串 · 47 B</small> | 档案编号 | 留空 |
| `tag`<small>字符串 · 63 B</small> | 印章短文 | `FILED` |
| `quote`<small>字符串 · 191 B</small> | 主要台词或短句，单行排版。 | 留空 |
| `detail`<small>字符串 · 159 B</small> | 次级说明、地点或备注，单行排版。 | 留空 |
| `rating`<small>整数 · 0–5</small> | 菱形数量。超出范围回到 0，0 不点亮评级标记。 | `0` |
| `color`<small>颜色</small> | 模板强调色，格式为 `#RRGGBB`。 | <span class="color-chip" style="background-color:#B32649"></span>`#B32649` |
| `icon`<small>图片路径</small> | 蜡封内 20×19。只读取当前包。 | 模板装饰 |
| `logo`<small>图片路径</small> | 右上书签 32×42。只读取当前包。 | 无外部标志 |

[返回模板对照](/docs/epconfig#模板对照)

## 原神

`overlay.type` 填 `genshin`，`overlay.options` 共 13 个字段。星图和风叶展开，展示时星芒沿连线移动。

`group`、`role` 和 `tag` 排在左上，`code` 位于星图下方。

```json epconfig
{
  "version": 3,
  "uuid": "01a7e3d6-1e6d-4abc-9182-7a02b9516007",
  "name": "栖风",
  "description": "原神 · 字段示例",
  "screen": "720x1280",
  "icon": "icon.png",
  "loop": {
    "file": "loop.mp4"
  },
  "overlay": {
    "type": "genshin",
    "options": {
      "appear_time": 300000,
      "name": "栖风",
      "alias": "WINDSONG",
      "group": "白羽港",
      "role": "巡林员",
      "code": "Nº 07",
      "tag": "风",
      "quote": "在风停之前，我们再走一程。",
      "detail": "流萤座",
      "rating": 5,
      "color": "#93E5DB"
    }
  }
}
```

| 字段与类型 | 用途 | 必填或默认值 |
| --- | --- | --- |
| `appear_time`<small>正整数 · µs</small> | 进入循环展示后，通行证开始入场前等待的时间。300000 为 0.3 秒。 | **必填** |
| `name`<small>字符串 · 95 B</small> | 卡片主标题，可与列表名称不同。 | 顶层 `name` |
| `alias`<small>字符串 · 95 B</small> | 英文名、别名或第二标题。 | 留空 |
| `group`<small>字符串 · 95 B</small> | 地区或组织 | 留空 |
| `role`<small>字符串 · 95 B</small> | 身份 | 留空 |
| `code`<small>字符串 · 47 B</small> | 图鉴编号 | 留空 |
| `tag`<small>字符串 · 63 B</small> | 元素 | 留空 |
| `quote`<small>字符串 · 191 B</small> | 主要台词或短句，单行排版。 | 留空 |
| `detail`<small>字符串 · 159 B</small> | 次级说明、地点或备注，单行排版。 | 留空 |
| `rating`<small>整数 · 0–5</small> | 星芒数量。超出范围回到 0，0 不点亮评级标记。 | `0` |
| `color`<small>颜色</small> | 模板强调色，格式为 `#RRGGBB`。 | <span class="color-chip" style="background-color:#93E5DB"></span>`#93E5DB` |
| `icon`<small>图片路径</small> | 底部星盘 26×26。只读取当前包。 | 模板装饰 |
| `logo`<small>图片路径</small> | 左上 92×34。只读取当前包。 | 无外部标志 |

[返回模板对照](/docs/epconfig#模板对照)

## 绝区零

`overlay.type` 填 `zzz`，`overlay.options` 共 13 个字段。录像带转轴启动，展示时播放灯和游标持续活动。

`icon` 是右下贴纸，`logo` 是右上标志。它们与素材列表缩略图相互独立。

```json epconfig
{
  "version": 3,
  "uuid": "01a7e3d6-1e6d-4abc-9182-7a02b9516008",
  "name": "橘夏",
  "description": "绝区零 · 字段示例",
  "screen": "720x1280",
  "icon": "icon.png",
  "loop": {
    "file": "loop.mp4"
  },
  "overlay": {
    "type": "zzz",
    "options": {
      "appear_time": 300000,
      "name": "橘夏",
      "alias": "NATSU",
      "group": "东街放映社",
      "role": "强攻",
      "code": "REC-07",
      "tag": "电",
      "quote": "倒带到刚才那一秒！",
      "detail": "SIDE A   /   24 FPS",
      "rating": 3,
      "color": "#C4FF3D"
    }
  }
}
```

| 字段与类型 | 用途 | 必填或默认值 |
| --- | --- | --- |
| `appear_time`<small>正整数 · µs</small> | 进入循环展示后，通行证开始入场前等待的时间。300000 为 0.3 秒。 | **必填** |
| `name`<small>字符串 · 95 B</small> | 卡片主标题，可与列表名称不同。 | 顶层 `name` |
| `alias`<small>字符串 · 95 B</small> | 英文名、别名或第二标题。 | 留空 |
| `group`<small>字符串 · 95 B</small> | 阵营 | `VIDEO ARCHIVE` |
| `role`<small>字符串 · 95 B</small> | 定位 | `SIDE  A` |
| `code`<small>字符串 · 47 B</small> | 录像带编号 | `SP  /  01` |
| `tag`<small>字符串 · 63 B</small> | 属性 | 留空 |
| `quote`<small>字符串 · 191 B</small> | 主要台词或短句，单行排版。 | 留空 |
| `detail`<small>字符串 · 159 B</small> | 次级说明、地点或备注，单行排版。 | 留空 |
| `rating`<small>整数 · 0–5</small> | 高亮刻度数量。超出范围回到 0，0 不点亮评级标记。 | `0` |
| `color`<small>颜色</small> | 模板强调色，格式为 `#RRGGBB`。 | <span class="color-chip" style="background-color:#C4FF3D"></span>`#C4FF3D` |
| `icon`<small>图片路径</small> | 右下贴纸 35×35。只读取当前包。 | 模板装饰 |
| `logo`<small>图片路径</small> | 右上 109×38。只读取当前包。 | 无外部标志 |

[返回模板对照](/docs/epconfig#模板对照)

## 鸣潮

`overlay.type` 填 `wuwa`，`overlay.options` 共 13 个字段。双向波形展开，展示时谐波与仪表持续变化。

主名与组织在左上，属性在右上。职能与附注在波形下方。

```json epconfig
{
  "version": 3,
  "uuid": "01a7e3d6-1e6d-4abc-9182-7a02b9516009",
  "name": "汐音",
  "description": "鸣潮 · 字段示例",
  "screen": "720x1280",
  "icon": "icon.png",
  "loop": {
    "file": "loop.mp4"
  },
  "overlay": {
    "type": "wuwa",
    "options": {
      "appear_time": 300000,
      "name": "汐音",
      "alias": "RESONANCE",
      "group": "听潮研究所",
      "role": "协同",
      "code": "RX-017",
      "tag": "衍射",
      "quote": "听见了吗？那是海的回声。",
      "detail": "信号稳定   /   440 Hz",
      "rating": 5,
      "color": "#7BF4F1"
    }
  }
}
```

| 字段与类型 | 用途 | 必填或默认值 |
| --- | --- | --- |
| `appear_time`<small>正整数 · µs</small> | 进入循环展示后，通行证开始入场前等待的时间。300000 为 0.3 秒。 | **必填** |
| `name`<small>字符串 · 95 B</small> | 卡片主标题，可与列表名称不同。 | 顶层 `name` |
| `alias`<small>字符串 · 95 B</small> | 英文名、别名或第二标题。 | 留空 |
| `group`<small>字符串 · 95 B</small> | 组织或地区 | 留空 |
| `role`<small>字符串 · 95 B</small> | 职能 | 留空 |
| `code`<small>字符串 · 47 B</small> | 频段编号 | `RESONANCE` |
| `tag`<small>字符串 · 63 B</small> | 属性 | 留空 |
| `quote`<small>字符串 · 191 B</small> | 主要台词或短句，单行排版。 | 留空 |
| `detail`<small>字符串 · 159 B</small> | 次级说明、地点或备注，单行排版。 | 留空 |
| `rating`<small>整数 · 0–5</small> | 星芒数量。超出范围回到 0，0 不点亮评级标记。 | `0` |
| `color`<small>颜色</small> | 模板强调色，格式为 `#RRGGBB`。 | <span class="color-chip" style="background-color:#7BF4F1"></span>`#7BF4F1` |
| `icon`<small>图片路径</small> | 右上仪表 32×32。只读取当前包。 | 模板装饰 |
| `logo`<small>图片路径</small> | 右下 84×43。只读取当前包。 | 无外部标志 |

[返回模板对照](/docs/epconfig#模板对照)

## 弹丸论破 V3

`overlay.type` 填 `danganronpa_v3`，`overlay.options` 共 13 个字段。姓名逐字旋转落位，展示时圆盘转动，台词上沿有流光。

姓名最多取 24 个字符，还受版面宽度限制。未给 `icon` 时，编号盘取 `code` 结尾的 1 至 3 位数字，其他情况显示 03。

```json epconfig
{
  "version": 3,
  "uuid": "01a7e3d6-1e6d-4abc-9182-7a02b9516010",
  "name": "白川 律",
  "description": "弹丸论破 V3 · 字段示例",
  "screen": "720x1280",
  "icon": "icon.png",
  "loop": {
    "file": "loop.mp4"
  },
  "overlay": {
    "type": "danganronpa_v3",
    "options": {
      "appear_time": 300000,
      "name": "白川 律",
      "alias": "RITSU SHIRAKAWA",
      "group": "学级档案",
      "role": "超高校级的调律师",
      "code": "NO. 03",
      "tag": "调查中",
      "quote": "这份证词里，有一个走调的音。",
      "detail": "钢琴室   /   第三章",
      "rating": 0,
      "color": "#FF2084"
    }
  }
}
```

| 字段与类型 | 用途 | 必填或默认值 |
| --- | --- | --- |
| `appear_time`<small>正整数 · µs</small> | 进入循环展示后，通行证开始入场前等待的时间。300000 为 0.3 秒。 | **必填** |
| `name`<small>字符串 · 95 B</small> | 卡片主标题，可与列表名称不同。 | 顶层 `name` |
| `alias`<small>字符串 · 95 B</small> | 英文名、别名或第二标题。 | 留空 |
| `group`<small>字符串 · 95 B</small> | 班级或分组 | `CLASS RECORD` |
| `role`<small>字符串 · 95 B</small> | 完整才能称号 | `TALENT  /  UNKNOWN` |
| `code`<small>字符串 · 47 B</small> | 学号 | `NO. 03` |
| `tag`<small>字符串 · 63 B</small> | 状态 | 留空 |
| `quote`<small>字符串 · 191 B</small> | 主要台词或短句，单行排版。 | 留空 |
| `detail`<small>字符串 · 159 B</small> | 次级说明、地点或备注，单行排版。 | 留空 |
| `rating`<small>整数 · 0–5</small> | 星芒数量。超出范围回到 0，0 不点亮评级标记。 | `0` |
| `color`<small>颜色</small> | 模板强调色，格式为 `#RRGGBB`。 | <span class="color-chip" style="background-color:#FF2084"></span>`#FF2084` |
| `icon`<small>图片路径</small> | 编号盘 38×38。只读取当前包。 | 模板装饰 |
| `logo`<small>图片路径</small> | 右上 82×48。只读取当前包。 | 无外部标志 |

[返回模板对照](/docs/epconfig#模板对照)
