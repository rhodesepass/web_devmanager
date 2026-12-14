<template>
  <div>
    <v-dialog
      v-model="showNotReady"
      max-width="480"
      persistent
    >
      <v-card rounded="lg">
        <v-card-title class="d-flex align-start ga-3 pa-5 pb-3">
          <v-avatar color="warning" size="44" variant="tonal">
            <v-icon icon="mdi-alert" size="24" />
          </v-avatar>
          <div class="pt-1">
            <div class="text-h6 font-weight-medium">功能尚未准备好</div>
            <div class="text-body-2 text-medium-emphasis mt-1">
              更换开机 Logo 依赖固件侧支持
            </div>
          </div>
        </v-card-title>

        <v-divider />

        <v-card-text class="pa-5 text-body-2">
          <p class="mb-3">
            此功能目前仍在完善中。设备固件需要包含可替换的开机 Logo 分区与相关支持，
            才能正常写入。
          </p>
          <p class="mb-0">
            如果你用的不是自己从 git 拉下来编译的固件，大概率没有这个功能——
            强行操作多半会失败，甚至读不到可用的 Logo 节点。
          </p>
        </v-card-text>

        <v-card-actions class="pa-5 pt-0">
          <v-spacer />
          <v-btn color="primary" @click="showNotReady = false">
            我知道了
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <PageHeader
      subtitle="通过 WebUSB 更换设备的开机画面（不触碰内核与用户数据）"
      title="开机 Logo"
    />

    <BrowserWarning v-if="!isSupported" class="mb-4" />

    <v-alert
      class="mb-4"
      density="comfortable"
      icon="mdi-power"
      type="info"
      variant="tonal"
    >
      <div class="text-body-2">
        <strong>进入 FEL 模式：</strong>拔出 SD 卡，关闭板子电源，按住 FEL 按钮（从上往下第五个按钮），再按住电源键（最下面的按钮）上电。
      </div>

      <div class="text-body-2 mt-1">
        本功能只重写 Logo 所在的 dtbs 区域，内核、系统与用户数据不受影响；写入前若发现放不下会直接中止，不会碰设备。
      </div>
    </v-alert>

    <v-row>
      <v-col cols="12" lg="7">
        <v-card>
          <v-stepper
            v-model="step"
            class="elevation-0"
            flat
            hide-actions
          >
            <v-stepper-header>
              <v-stepper-item
                :complete="step > 1"
                subtitle="预览与压缩检查"
                title="选择图片"
                :value="1"
              />

              <v-divider />

              <v-stepper-item
                :complete="step > 2"
                subtitle="载入临时 U-Boot"
                title="授权 FEL"
                :value="2"
              />

              <v-divider />

              <v-stepper-item
                :complete="step > 3"
                subtitle="读取并写回 Logo"
                title="授权 DFU"
                :value="3"
              />

              <v-divider />

              <v-stepper-item
                :complete="done"
                title="完成"
                :value="4"
              />
            </v-stepper-header>

            <v-stepper-window>
              <v-stepper-window-item :value="1">
                <v-card-text>
                  <p class="text-body-2 text-medium-emphasis mb-4">
                    选择一张图片作为开机画面。图片会等比缩放放进屏幕（黑边填充）并转成 RGB565。
                    设备上的 Logo 存储空间只有 1 MiB 且需要 gzip 压得动 —— 纯色块、少细节的图最合适，
                    照片类图像多半装不下。
                  </p>

                  <v-file-input
                    accept="image/*"
                    density="compact"
                    label="Logo 图片"
                    :loading="rendering"
                    :model-value="imageFile"
                    prepend-icon="mdi-image"
                    variant="outlined"
                    @update:model-value="onImageFile"
                  />

                  <v-row v-if="previews.length > 0" class="mb-2" dense>
                    <v-col
                      v-for="preview in previews"
                      :key="`${preview.width}x${preview.height}`"
                      cols="6"
                    >
                      <v-card variant="outlined">
                        <v-img
                          :aspect-ratio="preview.width / preview.height"
                          class="bg-black"
                          :src="preview.dataUrl"
                        />

                        <v-card-text class="pa-2">
                          <div class="text-caption">
                            {{ preview.width }}x{{ preview.height }} ·
                            压缩后 {{ formatBytes(preview.gzBytes) }}
                            （raw 的 {{ Math.round(preview.gzBytes / preview.rawBytes * 100) }}%）
                          </div>

                          <div
                            v-if="preview.poor"
                            class="text-caption text-error"
                          >
                            几乎没压动，这张图大概率装不进设备
                          </div>
                        </v-card-text>
                      </v-card>
                    </v-col>
                  </v-row>

                  <p v-if="previews.length > 0" class="text-caption text-medium-emphasis">
                    两种分辨率对应不同机种的屏幕。实际写入哪一份由设备自己决定：
                    工具会读取设备当前使用的屏幕，只替换该分辨率的 Logo。
                  </p>

                  <v-divider class="my-3" />

                  <v-btn-toggle
                    v-model="felbootSource"
                    class="mb-3"
                    color="primary"
                    density="comfortable"
                    divided
                    mandatory
                    variant="outlined"
                  >
                    <v-btn size="small" value="manifest">在线下载 FEL U-Boot</v-btn>
                    <v-btn size="small" value="manual">手动指定 u-boot.bin</v-btn>
                  </v-btn-toggle>

                  <template v-if="felbootSource === 'manifest'">
                    <v-alert
                      v-if="manifestError"
                      class="mb-2"
                      density="compact"
                      type="error"
                      variant="tonal"
                    >
                      {{ manifestError }}
                      <v-btn
                        class="ml-2"
                        size="x-small"
                        variant="tonal"
                        @click="loadManifest"
                      >
                        重试
                      </v-btn>
                    </v-alert>

                    <p v-else class="text-caption text-medium-emphasis">
                      <template v-if="manifestLoading">正在加载固件清单...</template>

                      <template v-else-if="manifestEntry">
                        将使用固件清单最新版本（{{ manifestEntry.title }}）的 FEL U-Boot。
                        它只在设备内存里临时运行，不会写进设备。
                      </template>
                    </p>
                  </template>

                  <v-file-input
                    v-else
                    v-model="felbootFile"
                    density="compact"
                    label="u-boot.bin（FEL 用）"
                    prepend-icon="mdi-chip"
                    variant="outlined"
                  />
                </v-card-text>

                <v-card-actions>
                  <v-spacer />

                  <v-btn
                    color="primary"
                    :disabled="!canStart || preparing"
                    :loading="preparing || downloadingFirmware"
                    @click="onGoToFel"
                  >
                    下一步
                  </v-btn>
                </v-card-actions>
              </v-stepper-window-item>

              <v-stepper-window-item :value="2">
                <v-card-text>
                  <p class="text-body-2 mb-2">
                    确认设备已进入 FEL 模式后点击下方按钮。此阶段只把临时 U-Boot 载入设备内存运行，
                    不会写入任何数据。
                  </p>

                  <p class="text-caption text-medium-emphasis">
                    U-Boot 启动后设备会自动进入 DFU 模式，届时需要再点一次按钮授权 DFU 设备。
                  </p>
                </v-card-text>

                <v-card-actions>
                  <v-btn
                    :disabled="running"
                    variant="text"
                    @click="step = 1"
                  >
                    上一步
                  </v-btn>

                  <v-spacer />

                  <v-btn
                    color="primary"
                    :disabled="!isSupported || !canStart || preparing"
                    :loading="preparing || stage === 'fel-running'"
                    @click="onStart"
                  >
                    授权 FEL 并开始
                  </v-btn>
                </v-card-actions>
              </v-stepper-window-item>

              <v-stepper-window-item :value="3">
                <v-card-text>
                  <p class="text-body-2 mb-2">
                    设备已重启进入 DFU 模式。点击下方按钮授权后，工具会读取设备当前的屏幕型号与
                    Logo 数据，只替换设备实际使用的那个分辨率，然后写回并让设备继续启动。
                  </p>

                  <p class="text-caption text-medium-emphasis">
                    如果图片压缩后放不进 Logo 存储空间，会在写入前中止，设备保持原样。
                  </p>
                </v-card-text>

                <v-card-actions>
                  <v-spacer />

                  <v-btn
                    color="error"
                    :loading="stage === 'dfu-running'"
                    @click="continueDfuStage"
                  >
                    授权 DFU 并写入
                  </v-btn>
                </v-card-actions>
              </v-stepper-window-item>

              <v-stepper-window-item :value="4">
                <v-card-text>
                  <v-alert
                    v-if="done"
                    density="compact"
                    type="success"
                    variant="tonal"
                  >
                    Logo 已写入，设备会继续启动，下次开机即可看到新画面。
                  </v-alert>

                  <v-alert
                    v-else-if="stage === 'failed'"
                    density="compact"
                    type="error"
                    variant="tonal"
                  >
                    <span class="pre-line">{{ error || '写入失败' }}</span>
                  </v-alert>
                </v-card-text>

                <v-card-actions>
                  <v-spacer />

                  <v-btn
                    color="primary"
                    variant="text"
                    @click="onReset"
                  >
                    重新开始
                  </v-btn>
                </v-card-actions>
              </v-stepper-window-item>
            </v-stepper-window>
          </v-stepper>
        </v-card>
      </v-col>

      <v-col cols="12" lg="5">
        <v-card>
          <v-card-title>状态</v-card-title>

          <v-card-text>
            <p class="text-body-2 mb-2">
              {{ status || '等待操作' }}
            </p>

            <v-alert
              v-if="error"
              class="mb-3"
              density="compact"
              type="error"
              variant="tonal"
            >
              <span class="pre-line">{{ error }}</span>
            </v-alert>

            <v-progress-linear
              v-if="progress != null"
              class="mb-4"
              color="primary"
              height="8"
              :model-value="progress * 100"
              rounded
            />

            <div class="flash-log pa-3 rounded bg-surface-variant">
              <div
                v-for="(line, index) in logs"
                :key="index"
                class="text-caption font-mono"
              >
                {{ line }}
              </div>

              <p
                v-if="logs.length === 0"
                class="text-caption text-medium-emphasis mb-0"
              >
                暂无日志
              </p>
            </div>
          </v-card-text>
        </v-card>
      </v-col>
    </v-row>
  </div>
</template>

<script lang="ts" setup>
  import { ref, watch } from 'vue'
  import BrowserWarning from '@/components/BrowserWarning.vue'
  import PageHeader from '@/components/PageHeader.vue'
  import { useBootLogo } from '@/composables/useBootLogo'

  const {
    isSupported,
    stage,
    running,
    done,
    status,
    error,
    logs,
    progress,
    imageFile,
    previews,
    rendering,
    felbootSource,
    felbootFile,
    manifestEntry,
    manifestLoading,
    manifestError,
    downloadingFirmware,
    canStart,
    setImage,
    loadManifest,
    prepareFelboot,
    startFelStage,
    continueDfuStage,
    resetState,
  } = useBootLogo()

  const step = ref(1)
  const preparing = ref(false)
  const showNotReady = ref(true)

  watch(stage, value => {
    switch (value) {
      case 'fel-running': {
        step.value = 2
        break
      }
      case 'awaiting-dfu':
      case 'dfu-running': {
        step.value = 3
        break
      }
      case 'done':
      case 'failed': {
        step.value = 4
        break
      }
      // No default
    }
  })

  function formatBytes (bytes: number): string {
    const sizeKb = bytes / 1024
    return sizeKb >= 1024
      ? `${(sizeKb / 1024).toFixed(2)} MiB`
      : `${sizeKb.toFixed(0)} KiB`
  }

  function onImageFile (value: File | File[] | null) {
    const file = Array.isArray(value) ? (value[0] ?? null) : value
    setImage(file)
  }

  async function onGoToFel () {
    if (preparing.value || !canStart.value) return
    preparing.value = true
    try {
      const ok = await prepareFelboot()
      if (!ok) return
    } finally {
      preparing.value = false
    }
    step.value = 2
  }

  async function onStart () {
    if (preparing.value) return
    preparing.value = true
    try {
      const ok = await prepareFelboot()
      if (!ok) return
      // felboot 已缓存时 prepareFelboot 立即返回，点击手势仍然有效
      await startFelStage()
    } finally {
      preparing.value = false
    }
  }

  function onReset () {
    resetState()
    step.value = 1
  }
</script>

<style scoped>
.flash-log {
  max-height: 420px;
  overflow-y: auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.font-mono {
  font-family: inherit;
  white-space: pre-wrap;
  word-break: break-all;
}

.pre-line {
  white-space: pre-line;
}
</style>
