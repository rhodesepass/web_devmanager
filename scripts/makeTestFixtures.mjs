// 生成 src/editor-core/__fixtures__ 下的测试用媒体文件。
// 这些文件不入库（体积 + 二进制不可 diff），clone 后跑测试前先执行本脚本：
//   node scripts/makeTestFixtures.mjs        已存在的跳过
//   node scripts/makeTestFixtures.mjs --force 全部重生成
// 依赖系统 ffmpeg，且需要 libx264 / libx265（--enable-gpl 构建）。

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'src', 'editor-core', '__fixtures__')
const force = process.argv.includes('--force')

const exportSpec = ['-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=60']
const h264 = ['-c:v', 'libx264', '-profile:v', 'high', '-level', '3.1', '-pix_fmt', 'yuv420p', '-crf', '20', '-an']
/** 探测器只读文件头，64x64 两帧足够，省体积 */
const tinySpec = ['-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=30', '-frames:v', '2']

const fixtures = [
  {
    name: 'next.mp4',
    note: 'Next 导出规格',
    args: ['-f', 'lavfi', '-i', 'testsrc2=size=720x1280:rate=60', '-frames:v', '30',
      '-c:v', 'libx265', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p', '-tune', 'zerolatency', '-an'],
  },
  {
    name: 'good.mp4',
    note: 'AVC 导入样本',
    args: [...exportSpec, '-frames:v', '30', ...h264, '-movflags', '+faststart'],
  },
  {
    name: 'rotated.mp4',
    note: 'tkhd 带 90° 旋转矩阵，应被导出校验拒绝',
    // -metadata rotate= 早就不写 tkhd 矩阵了，只有 -display_rotation 转封装才写
    args: ['-display_rotation', '90', '-i', '{from}', '-c', 'copy', '-movflags', '+faststart'],
    from: 'good.mp4',
  },
  {
    name: 'frag.mp4',
    note: 'fragmented MP4（带 moof），设备 demuxer 不支持',
    args: [...exportSpec, '-frames:v', '12', ...h264, '-movflags', 'frag_keyframe+empty_moov'],
  },
  {
    name: 'mp4v.mp4',
    note: 'MPEG-4 Part 2：非 H.264 编码，浏览器也解不了',
    args: [
      '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=30', '-frames:v', '6',
      '-c:v', 'mpeg4', '-tag:v', 'mp4v', '-pix_fmt', 'yuv420p', '-an',
    ],
  },
  {
    name: 'hevc.mp4',
    note: 'H.265 Main 8bit，hvc1 tag',
    args: [...tinySpec, '-c:v', 'libx265', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p', '-crf', '30', '-an'],
  },
  {
    name: 'hevc10.mp4',
    note: 'H.265 Main 10：codec string 的 profile_idc 与位深都要跟着变',
    args: [...tinySpec, '-c:v', 'libx265', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p10le', '-crf', '30', '-an'],
  },
  {
    name: 'hevc.mkv',
    note: 'Matroska 容器 + HEVC：容器能 demux 但编码不行',
    args: [...tinySpec, '-c:v', 'libx265', '-pix_fmt', 'yuv420p', '-crf', '30', '-an'],
  },
  {
    name: 'h264.mkv',
    note: 'Matroska 容器 + H.264：两者都可用',
    args: [...tinySpec, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '30', '-an'],
  },
]

mkdirSync(outDir, { recursive: true })

let made = 0
let skipped = 0
for (const fixture of fixtures) {
  const target = join(outDir, fixture.name)
  if (!force && existsSync(target)) {
    skipped++
    continue
  }
  const args = fixture.args.map(arg =>
    arg === '{from}' ? join(outDir, fixture.from) : arg,
  )
  execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args, target], {
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  console.log(`生成 ${fixture.name}  ${fixture.note}`)
  made++
}

console.log(`完成：新生成 ${made} 个，跳过 ${skipped} 个（加 --force 重生成）`)
