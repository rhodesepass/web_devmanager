import type { DeviceClient } from './types'
import { decode, from64, hex, quote, run, sysfs, to64, utf8 } from './next'

export const fields = [
  { label: '屏幕亮度', options: ['', '1', '2', '3', '4', '5', '6', '7', '8', '9'] },
  { label: '主题', options: ['Sable Ops', '孤星 Lone Trail'] },
  { label: '跳过入场动画' },
  { label: '隐藏信息层' },
  { label: '切换模式', options: ['顺序播放', '随机播放', '手动切换'] },
  { label: '自动切换间隔', options: ['1 分钟', '3 分钟', '5 分钟', '10 分钟', '30 分钟'] },
  { label: '低电量自动关机' },
  { label: '启动选项', options: ['仅显示 Logo', '标准信息', '滚动日志'] },
]

function valid (index: number, value: number) {
  const field = fields[index]
  return !!field && Number.isInteger(value) && (field.options ? !!field.options[value] : value === 0 || value === 1)
}

export function settingsPacket (change?: [number, number]) {
  const packet = new Uint8Array(change ? 47 : 45)
  const view = new DataView(packet.buffer)
  view.setUint32(0, packet.length - 4, true)
  packet[4] = 1
  packet.set(utf8.encode('EFS1'), 12)
  packet[16] = 1
  packet[18] = 19
  packet[20] = 1
  packet[36] = change ? 2 : 0
  packet[40] = 1
  packet[44] = 47
  if (change) {
    packet.set(change, 45)
  }
  return to64(packet)
}

export async function settings (c: DeviceClient, change?: [number, number]) {
  if (change && !valid(...change)) {
    throw new Error('设置超出范围')
  }
  const raw = from64(await run(c, `echo ${settingsPacket(change)} | base64 -d | epnfiles --stdio | base64`))
  const view = new DataView(raw.buffer)
  if (raw.length < 44 || view.getUint32(0, true) !== raw.length - 4 || decode(raw.slice(12, 16)) !== 'EFS1'
    || view.getUint32(16, true) !== 0x13_00_01 || view.getUint32(20, true) !== 1) {
    throw new Error('设备设置回复无效')
  }
  const errno = view.getUint32(24, true)
  if (errno || raw.length !== 52 || view.getUint32(36, true) !== 8) {
    throw new Error(`请先返回通行证主界面，再读取设置 (errno ${errno})`)
  }
  const values = [...raw.slice(44)]
  if (!values.every((v, i) => valid(i, v) || (i === 7 && v === 255))) {
    throw new Error('无法识别设备设置')
  }
  if (change && values[change[0]] !== change[1]) {
    throw new Error('设置回读不一致，请刷新')
  }
  return { values }
}

export async function clock (c: DeviceClient, command?: string) {
  if (command) {
    await run(c, 'epnbmc control ' + quote(command))
  }
  const fields = (await run(c, `cat ${sysfs}/time_status`)).split(/\s+/).map(Number)
  if (fields.length !== 5 || !fields.every(Number.isInteger)) {
    throw new Error('时钟回复无效')
  }
  const [valid, auto, offset, ,epoch] = fields as [number, number, number, number, number]
  if (command?.startsWith('time-policy ') && Number(command.slice(12)) !== auto) {
    throw new Error('自动校时开关未生效')
  }
  if (command?.startsWith('date ') && (!valid || Math.abs(epoch - Number(command.split(' ')[1])) > 10 || offset !== Number(command.split(' ')[2]))) {
    throw new Error('设备时间回读不一致')
  }
  return { valid, auto, offset, local: new Date((epoch + offset * 60) * 1000).toISOString().slice(0, 16) }
}

export async function savedNetwork (c: DeviceClient) {
  const name = await run(c, 'if test -f /root/.epass/wifi.conf; then cut -d " " -f 2 /root/.epass/wifi.conf; fi')
  return decode(Uint8Array.from(name.match(/[\da-f]{2}/gi) ?? [], s => Number.parseInt(s, 16)))
}

export async function configureNetwork (c: DeviceClient, ssid: string, password: string) {
  const name = utf8.encode(ssid)
  const secret = utf8.encode(password)
  if (name.length === 0 || name.length > 32 || (secret.length > 0 && (secret.length < 8 || secret.length > 63)) || (ssid + password).includes('\0')) {
    throw new Error('网络名需 1–32 字节，密码需 8–63 字节或留空')
  }
  // 整个试连在设备内执行，USB 中途断开时仍由同一进程释放自己的租约。
  const profile = `net-sta ${hex(name)} ${hex(secret) || '-'}`
  await run(c, `
set -e
umask 077
exec 9>/run/epnetwork.owner
flock -n 9 || { echo '通行证网络正在使用中' >&2; exit 1; }
exchange() (
  exec 8>/run/epnetwork.lock
  flock 8
  printf '%s' "$1" > ${sysfs}/network_request
  cat ${sysfs}/network_request
)
set -- $(exchange '${profile}')
test "$1" = lease && test "\${#2}" = 32 || { echo '无法启动设备试连' >&2; exit 1; }
lease="$2"
trap 'exchange "net-drop $lease" >/dev/null' EXIT
i=0
while test "$i" -lt 100; do
  set -- $(exchange net-info)
  if test "$1 $2 $3" = 'wifi 2 2' && test "$7" = "$lease"; then
    test "$(exchange "net-drop $lease")" = ok
    trap - EXIT
    temp=$(mktemp /root/.epass/wifi.conf.XXXXXX)
    printf '%s' '${profile}' > "$temp" && mv "$temp" /root/.epass/wifi.conf
    exit $?
  fi
  test "$3" = 1 || break
  sleep 0.2
  i=$((i+1))
done
echo '设备试连失败，原网络保持不变' >&2
exit 1`)
}
