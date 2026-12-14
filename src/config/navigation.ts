export const groups = [
  { title: '设备', items: [
    ['/', 'view-dashboard-outline', '设备概览'],
    ['/settings', 'tune-variant', '通行证设置'],
    ['/files', 'folder-outline', '文件管理'],
    ['/packages', 'apps', '应用管理'],
    ['/system', 'update', '系统更新'],
  ] },
  { title: '创作', items: [
    ['/dispimg', 'image-multiple-outline', '扩列图'],
    ['/materials/share', 'earth', '在线素材库'],
    ['/operators', 'account-box-multiple-outline', '干员素材'],
    ['/editor', 'movie-open-edit-outline', '素材编辑器'],
    ['/streetpass', 'contactless-payment-circle-outline', '擦身通信'],
    ['/studio', 'image-frame', '开机 Logo'],
  ] },
  { title: '工具', items: [
    ['/docs', 'book-open-page-variant-outline', '使用文档'],
    ['/app', 'cellphone-link', '手机 App'],
    ['/terminal', 'console', 'USB 终端'],
    ['/diagnostics', 'pulse', '调试工具'],
  ] },
] as const
