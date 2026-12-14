import type { OverlayConfig } from '../model'
import type { ProfileType } from '../profile'
import type { ArgbImage, FontRole, GlyphRasterizer, RasterizedLine } from './fbdraw'
import { describe, expect, it } from 'vitest'
import { createProfile } from '../profile'
import { getC8Assets } from './c8assets'
import { code128EncodeGs1 } from './code128'
import { OVERLAY_HEIGHT, OVERLAY_WIDTH } from './fbdraw'
import { isAcademyPass, isTalosPass, OPINFO_PASS_DURATION_US, OpinfoSession, PASS_EXIT_MS } from './passEngine'

/** 纯内存确定性字形光栅器，供 Node 单测检验排版、裁剪、渐进动画与帧重建一致性 */
const fakeRasterizer: GlyphRasterizer = {
  hasGlyph (cp: number, role: FontRole): boolean {
    if (cp < 0x20 || (cp >= 0x1_00_00 && cp < 0x2_00_00)) {
      return false
    }
    if (role === 'display') {
      return cp < 0x01_00
    }
    return true
  },
  measureGlyphWidth (cp: number, _role: FontRole, px: number): number {
    return cp >= 0x80 ? px : Math.max(4, Math.round(px * 0.55))
  },
  measureWidth (text: string, role: FontRole, px: number, letterSpace: number): number {
    if (!text) {
      return 0
    }
    let w = 0
    let n = 0
    for (const ch of text) {
      w += this.measureGlyphWidth(ch.codePointAt(0) ?? 0, role, px) + letterSpace
      n++
    }
    return n > 0 ? w - letterSpace : 0
  },
  rasterizeLine (text: string, role: FontRole, px: number, letterSpace: number): RasterizedLine {
    const width = Math.max(1, this.measureWidth(text, role, px, letterSpace))
    const ascent = Math.max(1, Math.round(px * 0.8))
    const descent = Math.max(1, Math.round(px * 0.25))
    const height = ascent + descent
    const alpha = new Uint8Array(width * height)
    let cursorX = 0
    for (const ch of text) {
      const cp = ch.codePointAt(0) ?? 0
      const gw = this.measureGlyphWidth(cp, role, px)
      if (cp !== 0x20) {
        const x0 = Math.min(width - 1, cursorX + 1)
        const x1 = Math.min(width, cursorX + Math.max(2, gw - 1))
        const y0 = Math.max(0, Math.round(ascent * 0.2))
        const y1 = Math.min(height, ascent)
        for (let y = y0; y < y1; y++) {
          alpha.fill(255, y * width + x0, y * width + x1)
        }
      }
      cursorX += gw + letterSpace
    }
    return { width, height, baselineOffset: ascent, alpha }
  },
}

function makeSolidImage (width: number, height: number, argb: number): ArgbImage {
  const pixels = new Uint32Array(width * height)
  pixels.fill(argb >>> 0)
  return { width, height, pixels }
}

function countNonZero (buf: Uint8Array | Uint32Array): number {
  let n = 0
  for (const v of buf) {
    if (v !== 0) {
      n++
    }
  }
  return n
}

function countRegionNonZero (buf: Uint8Array, x0: number, y0: number, w: number, h: number): number {
  let n = 0
  for (let y = y0; y < y0 + h; y++) {
    const off = y * OVERLAY_WIDTH
    for (let x = x0; x < x0 + w; x++) {
      if (buf[off + x] !== 0) {
        n++
      }
    }
  }
  return n
}

describe('drm_app_neo overlay C8 渲染引擎对齐', () => {
  it('正确解压全部 6 张烘焙段 *_2x.c8 模板资产', () => {
    const assets = getC8Assets()
    expect(assets.ak_bar.width).toBe(330)
    expect(assets.ak_bar.height).toBe(24)
    expect(assets.btm_left_bar.width).toBe(124)
    expect(assets.btm_left_bar.height).toBe(443)
    expect(assets.top_left_rect.width).toBe(84)
    expect(assets.top_left_rect.height).toBe(78)
    expect(assets.top_left_rhodes.width).toBe(114)
    expect(assets.top_left_rhodes.height).toBe(832)
    expect(assets.top_right_bar.width).toBe(128)
    expect(assets.top_right_bar.height).toBe(892)
    expect(assets.top_right_arrow.width).toBe(48)
    expect(assets.top_right_arrow.height).toBe(200)
  })

  it('Code128 GS1 编码与 code128.c 静区及起止符一致', () => {
    const bars = code128EncodeGs1('OPERATOR - ARKNIGHTS')
    expect(bars.length).toBeGreaterThan(60)
    expect(Array.from(bars.subarray(0, 10)).every(v => v === 0)).toBe(true)
    expect(Array.from(bars.subarray(-10)).every(v => v === 0)).toBe(true)
    expect(countNonZero(bars)).toBeGreaterThan(20)
  })

  it('arknights 入场渐进、3s 终态重建一致性、箭头待机滚动与三角裁剪一致', () => {
    const overlay: OverlayConfig = {
      type: 'arknights',
      appearTimeUs: 500_000,
      operatorName: 'AMIYA',
      operatorCode: 'ARKNIGHT - R001',
      barcodeText: 'OPERATOR - ARKNIGHTS',
      auxText: 'Operator of Rhodes Island\nCaster/Rhodes Island\nHypergryph',
      staffText: 'PRTS',
      color: '#3DBDFF',
      logoPreset: 'arknights',
      classIcon: 'caster',
      topLeftRhodes: '',
      topRightBarText: 'RHODES ISLAND',
    }
    const logo = makeSolidImage(200, 100, 0xFF_FF_44_22)
    const classIcon = makeSolidImage(106, 104, 0xFF_EE_EE_EE)

    const incremental = new OpinfoSession()
    incremental.prepare(overlay, '阿米娅', '', { logo, classIcon }, fakeRasterizer)
    for (let ms = 0; ms <= 3000; ms += 100) {
      incremental.render(ms * 1000)
    }

    const direct = new OpinfoSession()
    direct.prepare(overlay, '阿米娅', '', { logo, classIcon }, fakeRasterizer)
    direct.render(OPINFO_PASS_DURATION_US)

    // 增量逐帧推进到 3s 与单次重建 3s 终态逐像素一致（对齐 test_opinfo_scan.c）
    expect(Buffer.compare(Buffer.from(incremental.c8), Buffer.from(direct.c8))).toBe(0)

    // 条码区位于左下白底黑条区域，应有实心像素
    expect(countRegionNonZero(direct.c8, 2, 900, 100, 360)).toBeGreaterThan(20_000)

    // 右下角在曼哈顿直角三角内部非透明
    expect(direct.c8[(OVERLAY_HEIGHT - 4) * OVERLAY_WIDTH + (OVERLAY_WIDTH - 4)]).not.toBe(0)

    // 3s 之后右上箭头按 30fps 持续滚动
    const beforeArrow = direct.c8.slice()
    direct.render(OPINFO_PASS_DURATION_US + 100_000)
    expect(Buffer.compare(Buffer.from(beforeArrow), Buffer.from(direct.c8))).not.toBe(0)

    // 500ms 退场结束清空画面
    direct.render(OPINFO_PASS_DURATION_US, 200)
    expect(countNonZero(direct.c8)).toBeGreaterThan(0)
    direct.render(OPINFO_PASS_DURATION_US, PASS_EXIT_MS)
    // arknights 退场按分区擦除
    expect(countRegionNonZero(direct.c8, 140, 820, 580, 460)).toBe(0)
  })

  it('operators.c 特殊分支：ENDFIELD TALOS-II 与 Blue Archive 描述自动切换模板', () => {
    expect(isTalosPass('ENDFIELD TALOS-II')).toBe(true)
    expect(isTalosPass('ENDFILED TALOS-II  \t')).toBe(true)
    expect(isTalosPass('RHODES ISLAND')).toBe(false)

    expect(isAcademyPass('Blue Archive')).toBe(true)
    expect(isAcademyPass('Blue Archive.')).toBe(true)
    expect(isAcademyPass('Blue Archive - Shiroko')).toBe(true)
    expect(isAcademyPass('Arknights')).toBe(false)

    const arkAsEndfield: OverlayConfig = {
      type: 'arknights',
      appearTimeUs: 100_000,
      operatorName: 'PERLICA',
      operatorCode: '',
      barcodeText: 'EF-01',
      auxText: '',
      staffText: '',
      color: '#000000',
      logoPreset: null,
      classIcon: null,
      topLeftRhodes: 'ENDFIELD TALOS-II ',
      topRightBarText: '',
    }
    const session = new OpinfoSession()
    session.prepare(arkAsEndfield, '佩丽卡', '', {}, fakeRasterizer)
    session.render(OPINFO_PASS_DURATION_US)
    // endfield 顶部斜角横幅 (0..300, 28..96) 有暗底像素，而 arknights 此处无横幅
    expect(countRegionNonZero(session.c8, 10, 32, 200, 40)).toBeGreaterThan(4000)
  })

  it('全部 9 套档案通行证（含 bluearchive / endfield 及 7 套主题模板）入场、待机与退场完整运行', () => {
    const types: ProfileType[] = [
      'bluearchive',
      'endfield',
      'bangdream',
      'starrail',
      'manosaba',
      'genshin',
      'zzz',
      'wuwa',
      'danganronpa_v3',
    ]
    const icon = makeSolidImage(64, 64, 0xFF_44_CC_FF)
    const logo = makeSolidImage(140, 64, 0xFF_FF_AA_33)

    for (const type of types) {
      const profile = createProfile(type)
      if (type === 'bluearchive') {
        profile.text = {
          family_reading: 'スナオオカミ',
          family_name: '砂狼',
          given_name: 'シロコ',
          english_name: 'SUNAOKAMI SHIROKO',
          school: 'アビドス高等学校',
          club: '対策委員会',
          birthday: '5月16日',
          cv: '小倉唯',
        }
      } else if (type === 'endfield') {
        profile.text = {
          operator_name: 'PERLICA',
          operator_code: 'ENDFIELD SUPERVISOR',
          barcode_text: 'TALOS-001',
          staff_text: '协议同步完毕',
          aux_text: 'Endfield Industries\nTalos-II',
        }
        profile.opaquePanel = true
      } else {
        profile.rating = 5
        profile.text = {
          name: '测试角色',
          alias: 'TEST CHARACTER',
          group: '第一分队',
          role: '先锋',
          code: 'NO-042',
          tag: 'ACTIVE',
          quote: '愿前路永远晴朗。',
          detail: '终端档案记录同步通过。',
        }
      }

      const inc = new OpinfoSession()
      inc.prepare(profile, '默认角色名', '', { icon, logo, classIcon: icon, clubLogo: logo }, fakeRasterizer)
      inc.render(500_000)
      expect(countNonZero(inc.c8)).toBeGreaterThan(500)
      inc.render(1_500_000)
      inc.render(OPINFO_PASS_DURATION_US)
      const at3s = inc.c8.slice()
      expect(countNonZero(at3s)).toBeGreaterThan(15_000)

      const seek = new OpinfoSession()
      seek.prepare(profile, '默认角色名', '', { icon, logo, classIcon: icon, clubLogo: logo }, fakeRasterizer)
      seek.render(OPINFO_PASS_DURATION_US)
      expect(Buffer.compare(Buffer.from(at3s), Buffer.from(seek.c8))).toBe(0)

      // 待机阶段正常推进
      inc.render(OPINFO_PASS_DURATION_US + 1_250_000)
      expect(countNonZero(inc.c8)).toBeGreaterThan(15_000)

      // 500ms 退场结束完全清空
      inc.render(OPINFO_PASS_DURATION_US, PASS_EXIT_MS)
      expect(countNonZero(inc.c8)).toBe(0)
    }
  })

  it('image 模式独占 254 色调色板并按 cubic-bezier(0.42,0,0.58,1) 从底部滑入', () => {
    const img = makeSolidImage(OVERLAY_WIDTH, OVERLAY_HEIGHT, 0xFF_22_88_DD)
    const overlay: OverlayConfig = {
      type: 'image',
      appearTimeUs: 300_000,
      durationUs: 1_000_000,
      image: 'data:image/png;base64,iVBORw0KGgo=',
    }
    const session = new OpinfoSession()
    session.prepare(overlay, '整图测试', '普通整图描述', { fullImage: img }, fakeRasterizer)

    const r0 = session.render(0)
    expect(r0.visible).toBe(true)
    expect(r0.offsetY).toBe(OVERLAY_HEIGHT)

    const rMid = session.render(500_000)
    expect(rMid.offsetY).toBeGreaterThan(0)
    expect(rMid.offsetY).toBeLessThan(OVERLAY_HEIGHT)

    const rEnd = session.render(1_000_000)
    expect(rEnd.offsetY).toBe(0)
    expect(session.abgr32[0]).toBe(0xFF_DD_88_22)
  })
})
