export type Lang = 'zh' | 'en';

export interface Messages {
  pageTitle: string;
  toastClose: string;
  splashConnecting: string;
  brandHomeAria: string;
  githubAria: string;
  githubTitle: string;
  langSwitchLabel: string;
  langSwitchAria: string;
  langSwitchTitle: string;
  themeToLightAria: string;
  themeToDarkAria: string;
  themeToLightTitle: string;
  themeToDarkTitle: string;
  modeNavAria: string;
  modeShare: string;
  modeLan: string;
  heroTitleShare: string;
  heroTitleLan: string;
  heroSubShare: string;
  heroSubLan: string;
  dropOverlayShare: string;
  dropOverlayLan: string;
  winLanOnline: (count: number) => string;
  winLanReady: string;
  winOwner: string;
  winGuest: string;
  winLocked: string;
  shareLoadingHome: string;
  shareLoadingCode: (code: string) => string;
  pwdTitle: string;
  pwdDesc: (code: string) => string;
  pwdPlaceholder: string;
  pwdWrong: string;
  pwdFail: string;
  pwdBackHome: string;
  pwdUnlock: string;
  notFoundTitle: string;
  notFoundFallback: string;
  notFoundCreateNew: string;
  permBtn: string;
  uploadRuleTitle: string;
  roomSettingTitle: string;
  deletePolicyLabel: string;
  accessLimitLabel: string;
  followRoom: string;
  onlySelf: string;
  everyone: string;
  unlimited: string;
  burnOnce: string;
  timesCount: (n: number) => string;
  itemPwdPlaceholder: string;
  pinned: string;
  pin: string;
  reset: string;
  writePolicyLabel: string;
  writeCollab: string;
  writeOwnerOnly: string;
  defaultDeleteLabel: string;
  deleteOwnerOnly: string;
  deleteAnyone: string;
  roomPwdPlaceholderEdit: string;
  roomPwdPlaceholderNew: string;
  clearPwd: string;
  saveRoomSettings: string;
  nextRulePrefix: string;
  ruleOnlySelfDel: string;
  ruleAnyoneDel: string;
  ruleBurnOnce: string;
  ruleLimitTimes: (n: number) => string;
  rulePwd: string;
  clearRules: string;
  clearRulesTitle: string;
  sharePlaceholder: string;
  charCount: (n: number) => string;
  clearDraft: string;
  pickFileShare: string;
  uploading: string;
  quotaAria: (used: string, max: string) => string;
  quotaTooltip: (used: string, max: string, pct: number) => string;
  saveToClipboard: string;
  saving: string;
  readOnlyHint: string;
  syncBtn: (count: number) => string;
  emptyItemsNote: string;
  jumpPlaceholder: string;
  jumpAria: string;
  jumpOpen: string;
  rotateBtn: string;
  copyBtn: string;
  copiedBtn: string;
  copyCodeTitle: string;
  timerIdle: string;
  timerBurningIn: (countdown: string) => string;
  timerExpiring: string;
  burnNow: string;
  burnConfirm: string;
  burning: string;
  ownerOnlyDel: string;
  qrAlt: (code: string) => string;
  qrAltLarge: (code: string) => string;
  qrPlaceholder: string;
  qrCaption: string;
  qrTitle: string;
  shareLinkAria: string;
  qrModalAria: string;
  closeModalAria: string;
  copyLink: string;
  copiedLink: string;
  downloadQrPng: string;
  imgPreviewAria: (name: string) => string;
  downloadBtn: string;
  closePreviewAria: string;
  // LAN view
  lanCopyAddrTitle: string;
  lanOthersCount: (count: number) => string;
  lanWaiting: string;
  lanConnectingName: string;
  lanSelfTag: string;
  lanDiscovering: string;
  lanSaveNameTitle: string;
  lanRenameTitle: string;
  lanDone: string;
  lanRename: string;
  lanPeerTitle: string;
  lanSendBtn: string;
  lanSameAddr: string;
  lanEmptyPrefix: string;
  lanEmptySuffix: string;
  lanTargetSelected: (count: number) => string;
  lanTargetAll: string;
  lanTargetNone: string;
  lanPlaceholder: string;
  lanPickFileUnlimited: string;
  lanAutoClipOn: string;
  lanAutoClipOff: string;
  lanAutoClipTitleOk: string;
  lanAutoClipTitleNo: string;
  lanPushClip: string;
  lanSendCta: string;
  lanTrSendTo: (name: string) => string;
  lanTrRecvFrom: (name: string) => string;
  lanTrQueued: string;
  lanTrConnecting: string;
  lanTrDone: (speed: string) => string;
  lanTrSave: string;
  lanDismissAria: string;
  lanTrFailed: string;
  lanMsgOut: (name: string) => string;
  lanMsgIn: (name: string) => string;
  lanMsgCopy: string;
  lanMsgCopied: string;
  lanClearRecordAria: string;
  // Workspace toasts
  toastCopied: string;
  toastCopiedText: string;
  toastCopiedCode: string;
  toastCopiedLink: string;
  toastCopiedLanAddr: string;
  toastCopiedQrPng: string;
  toastCopyFailed: string;
  toastEnter8Code: string;
  toastRotated: string;
  toastRotateFailed: string;
  toastSavedShare: string;
  toastSaveFailed: string;
  toastNoPeers: string;
  toastSentLan: string;
  toastFileOver10M: (name: string) => string;
  toastUploadedFiles: (count: number) => string;
  toastUploadFailed: string;
  toastPastedHint: string;
  toastDeletedItem: string;
  toastDeleteFailed: string;
  toastBurnedRoom: string;
  toastBurnFailed: string;
  toastClearedPwd: string;
  toastUpdatedSettings: string;
  toastUpdateSettingsFailed: string;
  toastCannotCreateRoom: string;
  toastPwdExpired: string;
  toastRoomExpired: string;
  toastBackendFail: string;
  // ShareItemCard
  item: {
    file: string;
    text: string;
    pinned: string;
    independentPwd: string;
    burnOnce: string;
    leftCount: (rem: number, max: number) => string;
    onlySelfDel: string;
    anyoneDel: string;
    copy: string;
    copied: string;
    preview: string;
    loading: string;
    downloadAndBurn: string;
    download: string;
    policyAria: string;
    policyTitle: string;
    deleteAria: string;
    collapse: string;
    expandAll: (lines: number) => string;
    lockPwdAndBurn: string;
    lockPwdOnly: string;
    lockCountOnly: (max: number, rem: number) => string;
    pwdInputPlaceholder: string;
    revealAndBurn: string;
    reveal: string;
    filePwdPlaceholder: string;
    verifyDownload: string;
    wrongPwd: string;
    readFail: string;
    downloadFail: string;
    previewFail: string;
    burnedTextToast: string;
    burnedFileToast: string;
    clearedPwdToast: string;
    updatedPolicyToast: string;
    updatePolicyFail: string;
    deletePermLabel: string;
    accessLimitLabel: string;
    followRoom: string;
    onlySelf: string;
    everyone: string;
    unlimited: string;
    burnOnceShort: string;
    timesShort: (n: number) => string;
    pwdOverridePlaceholder: string;
    pwdOptionalPlaceholder: string;
    pinnedBtn: string;
    pinBtn: string;
    clearPwdBtn: string;
    saveBtn: string;
  };
  // useLanPeers hook
  lan: {
    fallbackPeer: string;
    autoSyncedFrom: (name: string) => string;
    receivedFrom: (name: string) => string;
    receivedFile: (name: string) => string;
    connLost: string;
    connTimeout: string;
    channelNotReady: string;
    noPeers: string;
    multiPeersLabel: (count: number) => string;
    sentFile: (name: string) => string;
    sendFail: string;
    clipboardHttpLimit: string;
    clipboardEmpty: string;
    clipboardPushed: string;
    clipboardNoPerm: string;
    autoClipHttpLimit: string;
    autoClipEnabled: string;
    autoClipPermHint: string;
  };
}

export const MESSAGES: Record<Lang, Messages> = {
  zh: {
    pageTitle: 'Swanote · 临时网页剪切板',
    toastClose: '点击关闭',
    splashConnecting: '正在连接工作台…',
    brandHomeAria: 'Swanote 首页',
    githubAria: '打开 GitHub 仓库',
    githubTitle: 'GitHub · imashen/swanote',
    langSwitchLabel: 'EN',
    langSwitchAria: '切换为英文',
    langSwitchTitle: 'Switch to English',
    themeToLightAria: '切换浅色主题',
    themeToDarkAria: '切换深色主题',
    themeToLightTitle: '浅色 · Paper',
    themeToDarkTitle: '深色 · Night',
    modeNavAria: '工作模式',
    modeShare: '分享码',
    modeLan: '局域网直传',
    heroTitleShare: '临时网页剪切板',
    heroTitleLan: '局域网直传',
    heroSubShare: '生成临时分享码与二维码 · 单板上限 50 MB · 15 分钟自动销毁，空置自动释放',
    heroSubLan: '同网段自动发现设备 · 不限大小 WebRTC P2P 满速直传 · 浏览器剪切板自动同步',
    dropOverlayShare: '松开以上传文件至临时分享码（单文件 ≤10 MB）',
    dropOverlayLan: '松开以通过局域网 P2P 满速直传（不限大小）',
    winLanOnline: (count) => `${count} 台在线`,
    winLanReady: '局域网监听',
    winOwner: '创建者',
    winGuest: '访客',
    winLocked: '密码保护',
    shareLoadingHome: '正在生成临时分享码…',
    shareLoadingCode: (code) => `正在打开 ${code}…`,
    pwdTitle: '此剪切板需要访问密码',
    pwdDesc: (code) => `分享码 ${code} 已开启 bcrypt 密码保护。`,
    pwdPlaceholder: '输入访问密码',
    pwdWrong: '密码不正确，请重试',
    pwdFail: '验证失败',
    pwdBackHome: '返回首页',
    pwdUnlock: '解锁进入',
    notFoundTitle: '剪切板不可用',
    notFoundFallback: '未找到对应内容，可能已超过 15 分钟自动销毁。',
    notFoundCreateNew: '生成新的临时分享码',
    permBtn: '权限与密码',
    uploadRuleTitle: '本次上传规则（作用于下一条文本 / 文件）',
    roomSettingTitle: '房间全局设置（仅创建者）',
    deletePolicyLabel: '删除权限',
    accessLimitLabel: '访问次数上限',
    followRoom: '跟随房间',
    onlySelf: '仅自己',
    everyone: '所有人',
    unlimited: '不限',
    burnOnce: '1次焚',
    timesCount: (n) => `${n}次`,
    itemPwdPlaceholder: '可选：为此条/此文件设独立密码',
    pinned: '已置顶',
    pin: '置顶',
    reset: '重置',
    writePolicyLabel: '写入权限',
    writeCollab: '所有人可加',
    writeOwnerOnly: '仅创建者',
    defaultDeleteLabel: '默认删除权限',
    deleteOwnerOnly: '仅创建者',
    deleteAnyone: '所有人可删',
    roomPwdPlaceholderEdit: '修改房间密码（覆盖）',
    roomPwdPlaceholderNew: '可选：设置房间访问密码',
    clearPwd: '清密码',
    saveRoomSettings: '保存房间设置',
    nextRulePrefix: '下条生效：',
    ruleOnlySelfDel: '仅自己可删',
    ruleAnyoneDel: '所有人可删',
    ruleBurnOnce: '阅后即焚',
    ruleLimitTimes: (n) => `限 ${n} 次`,
    rulePwd: '独立密码',
    clearRules: '清除',
    clearRulesTitle: '清除上传规则',
    sharePlaceholder: '粘贴文字、链接或截图 (Ctrl+V)，或拖入文件存入临时剪切板 (Ctrl/Cmd + Enter 存入)…',
    charCount: (n) => `${n} 字符`,
    clearDraft: '清空',
    pickFileShare: '选择文件 (≤10MB)',
    uploading: '上传中…',
    quotaAria: (used, max) => `存储空间已用 ${used} / ${max}`,
    quotaTooltip: (used, max, pct) => `已用 ${used} / ${max} (${pct}%)`,
    saveToClipboard: '存入剪切板',
    saving: '存入中…',
    readOnlyHint: '只读模式：仅创建者可以向此分享码添加新内容。',
    syncBtn: (count) => `同步 (${count})`,
    emptyItemsNote: '暂无存入内容。若未放入内容直接离开，此分享码会自动释放。',
    jumpPlaceholder: '输入分享码打开',
    jumpAria: '输入 8 位分享码',
    jumpOpen: '打开',
    rotateBtn: '换码',
    copyBtn: '复制',
    copiedBtn: '已复制',
    copyCodeTitle: '点击复制分享码',
    timerIdle: '空置待用 · 离开或 3 分钟自动释放',
    timerBurningIn: (c) => `${c} 后自动销毁`,
    timerExpiring: '即将销毁',
    burnNow: '立即销毁',
    burnConfirm: '确认销毁？',
    burning: '销毁中…',
    ownerOnlyDel: '仅创建者可删',
    qrAlt: (code) => `分享码 ${code} 二维码`,
    qrAltLarge: (code) => `分享码 ${code} 大图二维码`,
    qrPlaceholder: '生成二维码中…',
    qrCaption: '手机扫码同步 · 点击放大',
    qrTitle: '点击放大或下载二维码',
    shareLinkAria: '分享链接',
    qrModalAria: '二维码放大预览',
    closeModalAria: '关闭弹窗',
    copyLink: '复制链接',
    copiedLink: '已复制链接',
    downloadQrPng: '下载二维码 PNG',
    imgPreviewAria: (name) => `预览 ${name}`,
    downloadBtn: '下载',
    closePreviewAria: '关闭预览',
    lanCopyAddrTitle: '点击复制局域网访问地址',
    lanOthersCount: (count) => `${count} OTHER`,
    lanWaiting: 'WAITING',
    lanConnectingName: '连接中…',
    lanSelfTag: '（本机）',
    lanDiscovering: '局域网发现服务连接中',
    lanSaveNameTitle: '保存设备名称',
    lanRenameTitle: '修改本机显示名称',
    lanDone: '完成',
    lanRename: '改名',
    lanPeerTitle: '点击切换发送目标，或直接拖入多文件到此设备',
    lanSendBtn: '直传',
    lanSameAddr: '同一地址',
    lanEmptyPrefix: '在同 Wi-Fi 的手机或另一台电脑打开 ',
    lanEmptySuffix: ' 即可自动发现，支持多文件队列与不限大小 P2P 满速直传。',
    lanTargetSelected: (count) => `TARGET: ${count} PEER(S)`,
    lanTargetAll: 'TARGET: ALL PEERS',
    lanTargetNone: 'NO PEERS',
    lanPlaceholder: '粘贴文字、链接或截图 (Ctrl+V)，或拖入任意大小文件直传给局域网设备…',
    lanPickFileUnlimited: '选择文件直传 (不限大小)',
    lanAutoClipOn: '自动同步中',
    lanAutoClipOff: '自动同步剪切板',
    lanAutoClipTitleOk: '开启后聚焦页面时自动同步系统剪切板到局域网设备',
    lanAutoClipTitleNo: 'HTTP 局域网 IP 受浏览器安全策略限制，不支持自动读取剪切板；可手动粘贴或 P2P 直传',
    lanPushClip: '推送剪切板',
    lanSendCta: '局域网直传',
    lanTrSendTo: (name) => `发送至 ${name}`,
    lanTrRecvFrom: (name) => `接收自 ${name}`,
    lanTrQueued: ' · 排队等待…',
    lanTrConnecting: ' · 建立直连…',
    lanTrDone: (speed) => ` · 完成 ${speed}`,
    lanTrSave: '保存',
    lanDismissAria: '关闭记录',
    lanTrFailed: '传输失败',
    lanMsgOut: (name) => `发往 ${name}`,
    lanMsgIn: (name) => `来自 ${name}`,
    lanMsgCopy: '复制',
    lanMsgCopied: '已复制',
    lanClearRecordAria: '清除记录',
    toastCopied: '已复制',
    toastCopiedText: '已复制文本',
    toastCopiedCode: '已复制分享码',
    toastCopiedLink: '已复制分享链接',
    toastCopiedLanAddr: '已复制局域网地址',
    toastCopiedQrPng: '已下载二维码图片',
    toastCopyFailed: '复制失败，请手动选中复制',
    toastEnter8Code: '请输入完整的 8 位分享码',
    toastRotated: '已生成新的临时分享码',
    toastRotateFailed: '生成新分享码失败',
    toastSavedShare: '已存入临时剪切板',
    toastSaveFailed: '保存失败',
    toastNoPeers: '当前局域网内暂无其他在线设备',
    toastSentLan: '已即时推送到局域网设备',
    toastFileOver10M: (name) => `${name} 超过 10 MB 分享码上限；大文件请切换到「局域网直传」`,
    toastUploadedFiles: (count) => `已上传 ${count} 个文件到分享码`,
    toastUploadFailed: '文件上传失败',
    toastPastedHint: '已粘贴到输入框，按 Ctrl/Cmd + Enter 发送',
    toastDeletedItem: '已删除该条目',
    toastDeleteFailed: '删除失败',
    toastBurnedRoom: '剪切板已立即销毁',
    toastBurnFailed: '销毁失败',
    toastClearedPwd: '已清除访问密码',
    toastUpdatedSettings: '已更新权限设置',
    toastUpdateSettingsFailed: '更新设置失败',
    toastCannotCreateRoom: '无法创建临时剪切板，请确认后端已启动',
    toastPwdExpired: '密码错误或已失效，请重新输入',
    toastRoomExpired: '该剪切板不存在或已过期销毁',
    toastBackendFail: '连接后端服务失败',
    item: {
      file: '文件',
      text: '文本',
      pinned: '置顶',
      independentPwd: '独立密码',
      burnOnce: '阅后即焚',
      leftCount: (rem, max) => `剩 ${rem}/${max} 次`,
      onlySelfDel: '仅自己可删',
      anyoneDel: '所有人可删',
      copy: '复制',
      copied: '已复制',
      preview: '预览',
      loading: '加载中…',
      downloadAndBurn: '下载并销毁',
      download: '下载',
      policyAria: '单条权限设置',
      policyTitle: '管理此条目的权限、密码与置顶',
      deleteAria: '删除条目',
      collapse: '收起内容',
      expandAll: (lines) => `展开全部 (${lines} 行)`,
      lockPwdAndBurn: '已加密且阅后即焚，输入密码后查看',
      lockPwdOnly: '已设置独立访问密码',
      lockCountOnly: (max, rem) => `限看 ${max} 次（剩余 ${rem} 次），点击解锁查看`,
      pwdInputPlaceholder: '输入独立密码',
      revealAndBurn: '查看并销毁',
      reveal: '查看内容',
      filePwdPlaceholder: '输入文件独立密码',
      verifyDownload: '验证下载',
      wrongPwd: '密码不正确，请重试',
      readFail: '读取失败',
      downloadFail: '下载失败',
      previewFail: '图片预览失败',
      burnedTextToast: '内容已读取并从服务器销毁',
      burnedFileToast: '文件已下载并从服务器销毁',
      clearedPwdToast: '已清除单条密码',
      updatedPolicyToast: '已更新单条权限',
      updatePolicyFail: '更新权限失败',
      deletePermLabel: '删除权限',
      accessLimitLabel: '访问次数上限',
      followRoom: '跟随房间',
      onlySelf: '仅自己',
      everyone: '所有人',
      unlimited: '不限',
      burnOnceShort: '1次焚',
      timesShort: (n) => `${n}次`,
      pwdOverridePlaceholder: '输入新密码覆盖',
      pwdOptionalPlaceholder: '可选：设置独立密码',
      pinnedBtn: '已置顶',
      pinBtn: '置顶',
      clearPwdBtn: '清密码',
      saveBtn: '保存',
    },
    lan: {
      fallbackPeer: '局域网设备',
      autoSyncedFrom: (name) => `已自动同步来自 ${name} 的剪切板`,
      receivedFrom: (name) => `收到来自 ${name} 的局域网剪切板`,
      receivedFile: (name) => `已接收文件：${name}`,
      connLost: '连接已中断',
      connTimeout: '局域网直连超时，请确认两台设备在同一网络且未被防火墙拦截',
      channelNotReady: '数据通道未就绪',
      noPeers: '当前局域网内暂无其他在线设备',
      multiPeersLabel: (count) => `局域网 ${count} 台设备`,
      sentFile: (name) => `已直传完成：${name}`,
      sendFail: '直传失败',
      clipboardHttpLimit: '当前非安全上下文 (HTTP 局域网 IP)，浏览器限制自动读取剪切板，请直接粘贴发送',
      clipboardEmpty: '本机剪切板为空',
      clipboardPushed: '已推送本机剪切板到局域网',
      clipboardNoPerm: '未获得剪切板读取权限，请在浏览器弹窗中允许',
      autoClipHttpLimit: '自动读取剪切板需要 localhost 或 HTTPS；局域网 P2P 文件直传与手动粘贴仍可正常使用',
      autoClipEnabled: '已开启局域网自动剪切板同步',
      autoClipPermHint: '请允许浏览器读取剪切板权限以启用自动同步',
    },
  },
  en: {
    pageTitle: 'Swanote · Temporary Web Clipboard',
    toastClose: 'Click to dismiss',
    splashConnecting: 'Connecting workspace…',
    brandHomeAria: 'Swanote Home',
    githubAria: 'Open GitHub repository',
    githubTitle: 'GitHub · imashen/swanote',
    langSwitchLabel: '中',
    langSwitchAria: 'Switch to Chinese',
    langSwitchTitle: '切换为中文',
    themeToLightAria: 'Switch to light theme',
    themeToDarkAria: 'Switch to dark theme',
    themeToLightTitle: 'Light · Paper',
    themeToDarkTitle: 'Dark · Night',
    modeNavAria: 'Workspace mode',
    modeShare: 'Share Code',
    modeLan: 'LAN Drop',
    heroTitleShare: 'Temporary Clipboard',
    heroTitleLan: 'LAN Direct Drop',
    heroSubShare: 'Instant share codes & QR sync · 50 MB limit · Auto-burns in 15 min, releases when empty',
    heroSubLan: 'Auto-discover nearby devices · Unlimited WebRTC P2P file transfer · Clipboard sync',
    dropOverlayShare: 'Drop files to upload to share code (≤10 MB each)',
    dropOverlayLan: 'Drop files for full-speed LAN P2P transfer (no limit)',
    winLanOnline: (count) => `${count} Online`,
    winLanReady: 'LAN Ready',
    winOwner: 'Owner',
    winGuest: 'Guest',
    winLocked: 'Locked',
    shareLoadingHome: 'Generating temporary share code…',
    shareLoadingCode: (code) => `Opening ${code}…`,
    pwdTitle: 'Password required',
    pwdDesc: (code) => `Share code ${code} is protected with bcrypt.`,
    pwdPlaceholder: 'Enter password',
    pwdWrong: 'Incorrect password, please try again',
    pwdFail: 'Verification failed',
    pwdBackHome: 'Back home',
    pwdUnlock: 'Unlock',
    notFoundTitle: 'Clipboard unavailable',
    notFoundFallback: 'Not found — it may have expired after 15 minutes.',
    notFoundCreateNew: 'Generate new share code',
    permBtn: 'Access & Lock',
    uploadRuleTitle: 'Next upload rule (applies to next text / file)',
    roomSettingTitle: 'Room settings (owner only)',
    deletePolicyLabel: 'Delete policy',
    accessLimitLabel: 'Access limit',
    followRoom: 'Inherit',
    onlySelf: 'Private',
    everyone: 'Anyone',
    unlimited: '∞',
    burnOnce: '1× Burn',
    timesCount: (n) => `${n}×`,
    itemPwdPlaceholder: 'Optional: item password',
    pinned: 'Pinned',
    pin: 'Pin',
    reset: 'Reset',
    writePolicyLabel: 'Write access',
    writeCollab: 'Anyone',
    writeOwnerOnly: 'Owner only',
    defaultDeleteLabel: 'Default delete',
    deleteOwnerOnly: 'Owner only',
    deleteAnyone: 'Anyone',
    roomPwdPlaceholderEdit: 'Change room password',
    roomPwdPlaceholderNew: 'Optional: room password',
    clearPwd: 'Clear',
    saveRoomSettings: 'Save room settings',
    nextRulePrefix: 'Next item: ',
    ruleOnlySelfDel: 'Private delete',
    ruleAnyoneDel: 'Anyone can delete',
    ruleBurnOnce: 'Burn after read',
    ruleLimitTimes: (n) => `${n}× max`,
    rulePwd: 'Password',
    clearRules: 'Clear',
    clearRulesTitle: 'Clear upload rules',
    sharePlaceholder: 'Paste text, links or screenshots (Ctrl+V), or drop files (Ctrl/Cmd + Enter to save)…',
    charCount: (n) => `${n} chars`,
    clearDraft: 'Clear',
    pickFileShare: 'Add files (≤10 MB)',
    uploading: 'Uploading…',
    quotaAria: (used, max) => `Storage used ${used} / ${max}`,
    quotaTooltip: (used, max, pct) => `${used} / ${max} used (${pct}%)`,
    saveToClipboard: 'Save clip',
    saving: 'Saving…',
    readOnlyHint: 'Read-only: only the owner can add new items to this share code.',
    syncBtn: (count) => `Sync (${count})`,
    emptyItemsNote: 'Nothing saved yet. Empty codes release automatically when you leave.',
    jumpPlaceholder: 'Enter share code',
    jumpAria: 'Enter 8-character share code',
    jumpOpen: 'Open',
    rotateBtn: 'Rotate',
    copyBtn: 'Copy',
    copiedBtn: 'Copied',
    copyCodeTitle: 'Click to copy share code',
    timerIdle: 'Idle · Releases on leave or in 3m',
    timerBurningIn: (c) => `Burns in ${c}`,
    timerExpiring: 'Expiring…',
    burnNow: 'Burn now',
    burnConfirm: 'Confirm?',
    burning: 'Burning…',
    ownerOnlyDel: 'Owner only',
    qrAlt: (code) => `QR code for ${code}`,
    qrAltLarge: (code) => `Large QR code for ${code}`,
    qrPlaceholder: 'Generating QR…',
    qrCaption: 'Scan to sync · Click to zoom',
    qrTitle: 'Click to zoom or download QR code',
    shareLinkAria: 'Share link',
    qrModalAria: 'QR code preview',
    closeModalAria: 'Close modal',
    copyLink: 'Copy link',
    copiedLink: 'Copied',
    downloadQrPng: 'Download QR PNG',
    imgPreviewAria: (name) => `Preview ${name}`,
    downloadBtn: 'Download',
    closePreviewAria: 'Close preview',
    lanCopyAddrTitle: 'Click to copy LAN URL',
    lanOthersCount: (count) => `${count} OTHER`,
    lanWaiting: 'WAITING',
    lanConnectingName: 'Connecting…',
    lanSelfTag: ' (You)',
    lanDiscovering: 'Connecting to LAN discovery…',
    lanSaveNameTitle: 'Save device name',
    lanRenameTitle: 'Rename this device',
    lanDone: 'Done',
    lanRename: 'Rename',
    lanPeerTitle: 'Click to toggle target, or drop files onto this device',
    lanSendBtn: 'Send',
    lanSameAddr: 'the same URL',
    lanEmptyPrefix: 'Open ',
    lanEmptySuffix: ' on another device on the same Wi-Fi for instant P2P transfers.',
    lanTargetSelected: (count) => `TARGET: ${count} PEER(S)`,
    lanTargetAll: 'TARGET: ALL PEERS',
    lanTargetNone: 'NO PEERS',
    lanPlaceholder: 'Paste text, links or screenshots (Ctrl+V), or drop files of any size to send over LAN…',
    lanPickFileUnlimited: 'Send files (no limit)',
    lanAutoClipOn: 'Syncing',
    lanAutoClipOff: 'Auto-sync clipboard',
    lanAutoClipTitleOk: 'Automatically share OS clipboard with LAN peers when tab is focused',
    lanAutoClipTitleNo: 'Plain HTTP LAN IPs restrict automatic clipboard reads; paste or send files directly',
    lanPushClip: 'Push clipboard',
    lanSendCta: 'Send to LAN',
    lanTrSendTo: (name) => `To ${name}`,
    lanTrRecvFrom: (name) => `From ${name}`,
    lanTrQueued: ' · Queued…',
    lanTrConnecting: ' · Connecting…',
    lanTrDone: (speed) => ` · Done ${speed}`,
    lanTrSave: 'Save',
    lanDismissAria: 'Dismiss transfer',
    lanTrFailed: 'Transfer failed',
    lanMsgOut: (name) => `To ${name}`,
    lanMsgIn: (name) => `From ${name}`,
    lanMsgCopy: 'Copy',
    lanMsgCopied: 'Copied',
    lanClearRecordAria: 'Clear message',
    toastCopied: 'Copied',
    toastCopiedText: 'Text copied',
    toastCopiedCode: 'Share code copied',
    toastCopiedLink: 'Share link copied',
    toastCopiedLanAddr: 'LAN URL copied',
    toastCopiedQrPng: 'QR code downloaded',
    toastCopyFailed: 'Copy failed — please copy manually',
    toastEnter8Code: 'Enter a complete 8-character code',
    toastRotated: 'New share code generated',
    toastRotateFailed: 'Failed to rotate share code',
    toastSavedShare: 'Saved to clipboard',
    toastSaveFailed: 'Failed to save',
    toastNoPeers: 'No other devices online on LAN',
    toastSentLan: 'Sent to LAN peers',
    toastFileOver10M: (name) => `${name} exceeds 10 MB; switch to LAN Drop for large files`,
    toastUploadedFiles: (count) => `Uploaded ${count} file(s)`,
    toastUploadFailed: 'Upload failed',
    toastPastedHint: 'Pasted into editor — press Ctrl/Cmd + Enter to send',
    toastDeletedItem: 'Item deleted',
    toastDeleteFailed: 'Delete failed',
    toastBurnedRoom: 'Clipboard burned immediately',
    toastBurnFailed: 'Failed to burn clipboard',
    toastClearedPwd: 'Password removed',
    toastUpdatedSettings: 'Permissions updated',
    toastUpdateSettingsFailed: 'Failed to update settings',
    toastCannotCreateRoom: 'Unable to create clipboard — check backend status',
    toastPwdExpired: 'Password invalid or expired — please re-enter',
    toastRoomExpired: 'This clipboard does not exist or has expired',
    toastBackendFail: 'Failed to connect to backend service',
    item: {
      file: 'File',
      text: 'Text',
      pinned: 'Pinned',
      independentPwd: 'Locked',
      burnOnce: '1× Burn',
      leftCount: (rem, max) => `${rem}/${max} left`,
      onlySelfDel: 'Private del',
      anyoneDel: 'Anyone del',
      copy: 'Copy',
      copied: 'Copied',
      preview: 'Preview',
      loading: 'Loading…',
      downloadAndBurn: 'Download & burn',
      download: 'Download',
      policyAria: 'Item permissions',
      policyTitle: 'Manage delete policy, password and pin',
      deleteAria: 'Delete item',
      collapse: 'Collapse',
      expandAll: (lines) => `Show all (${lines} lines)`,
      lockPwdAndBurn: 'Encrypted & burn-after-read — enter password to view',
      lockPwdOnly: 'Protected with item password',
      lockCountOnly: (max, rem) => `Limit ${max} views (${rem} left) — click to unlock`,
      pwdInputPlaceholder: 'Enter item password',
      revealAndBurn: 'View & burn',
      reveal: 'View content',
      filePwdPlaceholder: 'Enter file password',
      verifyDownload: 'Verify & download',
      wrongPwd: 'Incorrect password',
      readFail: 'Failed to read',
      downloadFail: 'Download failed',
      previewFail: 'Preview failed',
      burnedTextToast: 'Viewed and burned from server',
      burnedFileToast: 'Downloaded and burned from server',
      clearedPwdToast: 'Item password cleared',
      updatedPolicyToast: 'Item permissions updated',
      updatePolicyFail: 'Failed to update permissions',
      deletePermLabel: 'Delete policy',
      accessLimitLabel: 'Access limit',
      followRoom: 'Inherit',
      onlySelf: 'Private',
      everyone: 'Anyone',
      unlimited: '∞',
      burnOnceShort: '1× Burn',
      timesShort: (n) => `${n}×`,
      pwdOverridePlaceholder: 'New password to override',
      pwdOptionalPlaceholder: 'Optional: item password',
      pinnedBtn: 'Pinned',
      pinBtn: 'Pin',
      clearPwdBtn: 'Clear',
      saveBtn: 'Save',
    },
    lan: {
      fallbackPeer: 'LAN device',
      autoSyncedFrom: (name) => `Auto-synced clipboard from ${name}`,
      receivedFrom: (name) => `Received LAN clipboard from ${name}`,
      receivedFile: (name) => `Received file: ${name}`,
      connLost: 'Connection lost',
      connTimeout: 'LAN connection timed out — check network and firewall',
      channelNotReady: 'Data channel not ready',
      noPeers: 'No other devices online on LAN',
      multiPeersLabel: (count) => `${count} LAN devices`,
      sentFile: (name) => `Sent file: ${name}`,
      sendFail: 'Transfer failed',
      clipboardHttpLimit: 'Plain HTTP LAN IPs restrict automatic clipboard reads — paste directly instead',
      clipboardEmpty: 'Local clipboard is empty',
      clipboardPushed: 'Local clipboard pushed to LAN',
      clipboardNoPerm: 'Clipboard permission denied — allow in browser prompt',
      autoClipHttpLimit: 'Auto-sync requires localhost or HTTPS; P2P transfers and manual paste still work',
      autoClipEnabled: 'LAN auto clipboard sync enabled',
      autoClipPermHint: 'Allow clipboard permission to enable auto-sync',
    },
  },
};
