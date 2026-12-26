import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'
import { images } from './vite.config.images'

export default defineConfig({
  resolve: {
    alias: {
      '@epass-images': images,
      '@': fileURLToPath(new URL('src', import.meta.url)),
    },
  },
  test: {
    // node 环境跑：editor-core 泄漏 DOM 依赖会直接炸测试
    environment: 'node',
    include: [
      'src/editor-core/**/*.test.ts',
      'src/config/**/*.test.ts',
      'src/utils/sharedMaterials.test.ts',
      'src/flash/**/*.test.ts',
      'src/usb/**/*.test.ts',
      'src/device/**/*.test.ts',
      'src/composables/useDevice.test.ts',
    ],
    passWithNoTests: true,
  },
})
