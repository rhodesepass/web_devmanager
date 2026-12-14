<template>
  <PageHeader subtitle="请让通行证停留在主界面。每项修改会单独保存并回读。" title="通行证设置" />
  <v-alert v-if="!device" variant="tonal">连接 ePass Next 后可读取设置。<v-btn to="/" variant="text">连接设备</v-btn></v-alert>

  <template v-else>
    <div class="actions mb-4">
      <v-btn :loading="busy" prepend-icon="mdi-refresh" variant="outlined" @click="refresh">重新读取</v-btn>
    </div>

    <v-alert v-if="error" class="mb-4" type="error" variant="tonal">{{ error }}</v-alert>

    <fieldset class="split" :disabled="busy">
      <div class="stack">
        <section v-for="group in sections" :key="group.title" class="panel">
          <h2 class="panel-title"><v-icon>{{ group.icon }}</v-icon>{{ group.title }}</h2>

          <template v-if="menu">
            <template v-for="i in group.ids" :key="i">
              <label v-if="i !== 5 || menu.values[4] !== 2" class="row">
                {{ fields[i]!.label }}
                <span v-if="menu.values[i] === 255" class="sub">当前不可用</span>

                <span v-else-if="!i" class="actions">
                  <input
                    max="9"
                    min="1"
                    type="range"
                    :value="menu.values[i]"
                    @change="change(i, Number(($event.target as HTMLInputElement).value))"
                  >
                  {{ menu.values[i] }} / 9
                </span>

                <select v-else-if="fields[i]!.options" :value="menu.values[i]" @change="change(i,Number(($event.target as HTMLSelectElement).value))">
                  <option v-for="(label,value) in fields[i]!.options" :key="value" :value="value">{{ label }}</option>
                </select>

                <input v-else :checked="menu.values[i] === 1" type="checkbox" @change="change(i,1-menu.values![i]!)">
              </label>
            </template>
          </template>

          <span v-else class="sub">{{ busy ? '正在读取…' : '主界面没有响应' }}</span>
          <v-btn v-if="group.ids.includes(7)" append-icon="mdi-chevron-right" to="/studio" variant="text">制作开机 Logo</v-btn>
        </section>

        <section class="panel">
          <h2 class="panel-title"><v-icon>mdi-clock-outline</v-icon>日期与时间</h2>

          <template v-if="time">
            <div class="numeric">{{ time.valid ? time.local.replace('T',' ') : '时间未设置' }} · UTC{{ time.offset >= 0 ? '+' : '' }}{{ time.offset/60 }}</div>
            <label class="row">连接时自动校时<input :checked="!!time.auto" type="checkbox" @change="setTime('time-policy '+(1-time.auto))"></label>

            <div class="actions">
              <input v-model="date" aria-label="设备日期时间" class="field" type="datetime-local">
              <v-btn :disabled="!date" variant="outlined" @click="setTime('date '+(Date.parse(date+'Z')/1000-time.offset*60)+' '+time.offset)">设置时间</v-btn>
              <v-btn color="primary" @click="setTime('date '+Math.floor(Date.now()/1000)+' '+(-new Date().getTimezoneOffset()))">同步本机时间</v-btn>
            </div>
          </template>
        </section>
      </div>

      <div class="stack">
        <section class="panel">
          <h2 class="panel-title"><v-icon>mdi-badge-account-outline</v-icon>设备名称</h2>

          <div class="actions">
            <input v-model.trim="name" aria-label="设备名称" class="field" :placeholder="identity?.default_name">
            <span class="sub">{{ utf8.encode(name).length }} / 32 字节</span>
            <v-btn color="primary" :disabled="!identity || utf8.encode(name).length>32" @click="rename">保存名称</v-btn>
          </div>

          <p class="sub mt-3">留空可恢复默认名称。同步更新设备的蓝牙广播名。</p>
        </section>

        <section class="panel">
          <h2 class="panel-title"><v-icon>mdi-bluetooth</v-icon>已绑定的设备</h2>

          <div v-for="bond in bonds" :key="bond.bond_id" class="row">
            <span>{{ bond.client_name || bond.bond_id }}</span>
            <v-btn color="error" variant="text" @click="unpair(bond)">解除绑定</v-btn>
          </div>

          <p v-if="bonds.length === 0" class="sub">没有可显示的绑定记录</p>
        </section>

        <section class="panel stack">
          <div><h2 class="panel-title"><v-icon>mdi-wifi</v-icon>设备网络</h2>
            <p>已保存的网络 · {{ saved || '无' }}</p>
            <p class="sub">USB 连接保持不变。通行证试连 2.4 GHz 网络成功后才替换原配置。</p>
          </div>

          <v-text-field v-model="ssid" hide-details label="网络名称" />

          <v-text-field
            v-model="password"
            autocomplete="new-password"
            hide-details
            label="密码（开放网络留空）"
            type="password"
          />

          <div class="actions">
            <v-btn color="primary" :disabled="!ssid" @click="save">试连并保存</v-btn>
            <v-btn :disabled="!saved" variant="text" @click="forget">忘记网络</v-btn>
          </div>
        </section>
      </div>
    </fieldset>
  </template>
</template>

<script lang="ts" setup>
  import { ref, watch } from 'vue'
  import PageHeader from '@/components/PageHeader.vue'
  import { useNext } from '@/composables/useNext'
  import { bmc, run, summary, utf8 } from '@/device/next'
  import { clock, configureNetwork, fields, savedNetwork, settings } from '@/device/settings'

  const sections = [
    { title: '显示与启动', icon: 'mdi-brightness-6', ids: [0, 1, 7, 6] },
    { title: '干员播放', icon: 'mdi-play-circle-outline', ids: [2, 3, 4, 5] },
  ]
  const { device, busy, task, error } = useNext()
  const menu = ref<Awaited<ReturnType<typeof settings>>>()
  const identity = ref<Awaited<ReturnType<typeof summary>>>()
  const time = ref<Awaited<ReturnType<typeof clock>>>()
  type Bond = { client_name: string, bond_id: string }
  const bonds = ref<Bond[]>([])
  const name = ref('')
  const saved = ref('')
  const date = ref('')
  const ssid = ref('')
  const password = ref('')
  function refresh () {
    return task(async c => {
      const results = await Promise.allSettled([settings(c), summary(c), clock(c), bmc(c, 'ble-bonds'), savedNetwork(c)] as const)
      if (device.value !== c) return
      const [m, n, t, b, s] = results
      menu.value = m.status === 'fulfilled' ? m.value : undefined
      identity.value = n.status === 'fulfilled' ? n.value : undefined
      time.value = t.status === 'fulfilled' ? t.value : undefined
      date.value = time.value?.valid ? time.value.local : ''
      name.value = identity.value?.name ?? ''
      saved.value = s.status === 'fulfilled' ? s.value : ''
      bonds.value = b.status === 'fulfilled' ? JSON.parse(b.value).bonds : []
      const failed = results.find(r => r.status === 'rejected')
      if (failed) throw failed.reason
    })
  }
  function change (index: number, value: number) {
    void task(async c => {
      try {
        menu.value = await settings(c, [index, value])
      } catch (error_) {
        menu.value = await settings(c); throw error_
      }
    }, '保存设置')
  }
  function setTime (request: string) {
    void task(async c => {
      time.value = await clock(c, request); date.value = time.value.local
    }, '校时')
  }
  function rename () {
    void task(async c => {
      if (/[\u0000-\u001F\u007F]/.test(name.value)) throw new Error('名称包含控制字符')
      await bmc(c, ('ble-name-set ' + name.value).trim())
      identity.value = await summary(c)
      if (identity.value.name !== name.value) throw new Error('设备名称回读不一致')
    }, '保存名称')
  }
  function unpair (bond: Bond) {
    if (!confirm('解除与 ' + bond.client_name + ' 的绑定？下次使用需要重新配对。')) return
    void task(async c => {
      if (!/^[a-f0-9]{16}$/i.test(bond.bond_id)) throw new Error('绑定 ID 无效')
      await bmc(c, 'ble-unpair ' + bond.bond_id)
      bonds.value = JSON.parse(await bmc(c, 'ble-bonds')).bonds
      if (bonds.value.some(b => b.bond_id === bond.bond_id)) throw new Error('设备未确认解绑')
    }, '解除绑定')
  }
  function save () {
    void task(async c => {
      await configureNetwork(c, ssid.value, password.value)
      password.value = ''
      saved.value = await savedNetwork(c)
      if (saved.value !== ssid.value) throw new Error('网络配置回读不一致')
    }, '验证并保存设备网络')
  }
  function forget () {
    if (!confirm('忘记 ' + saved.value + '？')) return
    void task(async c => {
      await run(c, 'rm /root/.epass/wifi.conf'); saved.value = await savedNetwork(c)
    }, '忘记网络')
  }
  watch(device, () => {
    password.value = ''; bonds.value = []; menu.value = undefined; void refresh()
  }, { immediate: true })
</script>
<style scoped>fieldset {border:0;min-width:0}</style>
