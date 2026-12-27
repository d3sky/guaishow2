/*
    i18n.js — 中英双语支持

*/
(function (global) {
    'use strict';

    var STORAGE_KEY = 'dezkvm_lang';       // 'auto' | 'zh' | 'en'
    var FALLBACK = 'zh';

    var DICT = {
        zh: {
            'menu.connectSerial': '连接串口',
            'menu.ocr': '框选识别',
            'menu.paste': '粘贴到远端',
            'menu.hotkeys': '快捷键',
            'menu.screenshot': '截图',
            'menu.record': '录屏',
            'menu.onscreenKeyboard': '屏幕键盘',
            'menu.fullscreen': '全屏',
            'menu.reload': '刷新页面',
            'menu.ctrlCmd': '互换 Ctrl 与 Win键',
            'menu.usbRoute': 'USB 路由：LOCAL（需先连接串口）',
            'menu.settings': '设置',
            'menu.disconnected': '未连接',
            'menu.connected': '已连接',

            'warn.alt': '浏览器提示',
            'warn.title': '当前浏览器不受支持',
            'warn.requires': '本应用需要 <strong>Chrome</strong>、<strong>Edge</strong> 或其他 <strong>基于 Chromium 的浏览器</strong> 才能正常使用。',
            'warn.serial': '当前浏览器不支持 Web Serial API，无法进行 USB HID 通信。',
            'warn.unsupported': '目前 <strong>不支持</strong> Firefox 和 Safari。',
            'warn.continue': '仍然继续',

            'overlay.noSignal': '采集卡已连接，但没有收到视频信号',

            'connect.step1': '请将USB-KVM设备根据上图与电脑连接。注意区分控制端和被控端',
            'connect.step2': '可切换USB-A - 该端口可以通过顶部『USB→LOACAL』按钮双端互相切换',
            'connect.step3': '点击下方『开始』按钮后，请允许调用采集卡摄像头和麦克风',
            'connect.start': '开始',
            'connect.dontShow': '不再显示',

            'serial.title': '连接串口',
            'serial.hint': '选择 USB-KVM 对应的串口号<br>点击『刷新列表』可重新枚举本机所有串口',
            'serial.empty': '未检测到串口，请插入设备后刷新。',
            'serial.refresh': '刷新列表',
            'serial.cancel': '取消',
            'serial.initRemoteHid': '正在初始化远端 HID…',

            'settings.menu.display': '显示',
            'settings.menu.audio': '音频',
            'settings.menu.keyboardMouse': '键盘和鼠标',
            'settings.menu.hotkeys': '快捷键',
            'settings.menu.advanced': '高级',
            'settings.menu.about': '关于',

            'settings.lang.label': '界面语言',
            'settings.lang.desc': '默认跟随系统语言，也可以手动指定。',
            'settings.lang.auto': '跟随系统',
            'settings.lang.zh': '简体中文',
            'settings.lang.en': 'English',

            'settings.display.title': '显示',
            'settings.display.theme': '颜色切换',
            'settings.display.themeEnable': '启用深色主题',
            'settings.display.videoDevice': '视频输入设备',
            'settings.display.videoDeviceDesc': '选择对应HDMI采集设备，默认保持「自动检测」即可<br>有多个HDMI采集设备需手动指定。',
            'settings.display.autoDetect': '自动检测',
            'settings.display.apply': '确认',
            'settings.display.cancel': '取消',
            'settings.display.resolution': '分辨率',
            'settings.display.resolutionDesc': 'HDMI采集输出「分辨率@帧率」，默认保持「自动」即可；<br>与USB协商速率有关，如无法显示可手动调低「分辨率@帧率」',
            'settings.display.auto': '自动',
            'settings.display.captureProps': '采集属性',
            'settings.display.capturePropsDesc': '当前视频采集设备的信息。',
            'settings.display.loading': '加载中…',
            'settings.display.fullscreen': '全屏',
            'settings.display.fullscreenDesc': '进入或退出浏览器全屏。',
            'settings.display.toggleFullscreen': '切换全屏',
            'settings.display.sharpening': '图像锐化',
            'settings.display.sharpeningDesc': '远端画面是终端时建议开启。可用时走 WebGL，不影响帧率。',
            'settings.display.sharpeningEnable': '启用图像锐化',
            'settings.display.terminal': '终端模式',
            'settings.display.terminalDesc': '从视频画面重建远端文本控制台，并以清晰可选中的文字终端叠在采集画面上。需在远端处于 Linux shell 提示符时做一次校准。不可与图像锐化同时使用。',
            'settings.display.terminalEnable': '启用终端模式',
            'settings.display.terminalScaleToFit': '适应窗口（放大终端区域以填满窗口）',
            'settings.display.terminalNotCalibrated': '未校准',
            'settings.display.calibrate': '校准',
            'settings.display.clearCalibration': '清除校准',
            'settings.display.resolutionTitle': '分辨率@刷新率',
            'settings.display.props.resolution': '分辨率',
            'settings.display.props.fps': '帧率',
            'settings.display.props.device': '设备',
            'settings.display.props.deviceId': '设备 ID',
            'settings.display.props.groupId': '分组 ID',
            'settings.display.props.aspectRatio': '宽高比',
            'settings.display.props.maxResolution': '最大分辨率',
            'settings.display.props.maxFps': '最大帧率',
            'settings.display.props.status': '状态',
            'settings.display.props.noVideo': '没有视频画面',
            'settings.display.props.live': '正在采集',
            'settings.display.props.ended': '已结束',
            'settings.display.toast.noDevice': '未找到 MS2109 视频采集设备，请连接后再试。',
            'settings.display.toast.revertedAuto': '视频输入已改回自动检测',
            'settings.display.toast.deviceUpdated': '已更新视频输入设备',
            'settings.display.autoDetectWith': '自动检测（{name}）',
            'settings.display.autoDetectNone': '自动检测（未找到采集设备）',
            'settings.display.deviceFallback': '视频设备 {index}',
            'settings.display.deviceUnnamed': '未命名设备',
            'settings.display.preview.noDevice': '未检测到采集设备。',
            'settings.display.preview.inUse': '当前正用于 KVM 画面。',
            'settings.display.preview.opening': '正在打开预览…',
            'settings.display.preview.hint': '这只是预览，点「确认」后才会切换 KVM 画面。',
            'settings.display.preview.failed': '无法打开此设备进行预览，它可能正被其他程序占用。',
            'settings.display.startFailed': '无法启动视频采集，请检查设备连接或改用其他分辨率 / 刷新率。',
            'settings.display.reapplying': '正在按所选分辨率@刷新率重新采集…',

            'settings.audio.title': '音频',
            'settings.audio.enable': '启用音频',
            'settings.audio.enableDesc': '打开或关闭远端画面的声音。',
            'settings.audio.gain': '额外增益',
            'settings.audio.gainDesc': '采集卡音源偏小或偏大时，用来调节音量。1.0 倍是原始音量；低于 1.0 倍减弱，高于 1.0 倍放大。增益过高可能出现削波或失真。',
            'settings.audio.toast.on': '已开启音频',
            'settings.audio.toast.off': '已关闭音频',
            'settings.kbm.toast.cursorOn': '已显示本地光标',
            'settings.kbm.toast.cursorOff': '已隐藏本地光标',
            'settings.kbm.toast.circleOn': '已使用圆圈指针',
            'settings.kbm.toast.circleOff': '已使用默认指针',

            'settings.kbm.title': '键盘和鼠标',
            'settings.kbm.showCursor': '显示本地光标',
            'settings.kbm.showCursorDesc': '是否在远端画面上显示本机鼠标指针。',
            'settings.kbm.circleCursor': '鼠标指针改为圆圈',
            'settings.kbm.circleCursorDesc': '将网页鼠标指针换成圆圈样式。',
            'settings.kbm.invertScroll': '反转滚轮',
            'settings.kbm.invertScrollDesc': '反转远端画面上的滚轮方向。',
            'settings.kbm.relativeMouse': '相对鼠标',
            'settings.kbm.relativeMouseDesc': '开启或关闭相对鼠标模式。',
            'settings.kbm.relativeMouseMode': '相对鼠标模式',
            'settings.kbm.sensitivity': '相对鼠标灵敏度',
            'settings.kbm.sensitivityDesc': '调节相对鼠标模式下的移动灵敏度。',
            'settings.kbm.jiggler': '鼠标防休眠',
            'settings.kbm.jigglerDesc': '空闲 30 秒后轻微移动鼠标，避免远端进入休眠。',
            'settings.kbm.jigglerEnable': '启用鼠标防休眠',
            'settings.kbm.askOnPaste': '粘贴时询问',
            'settings.kbm.askOnPasteDesc': '按 Ctrl+V 时询问：把快捷键发给远端，还是输入本机剪贴板内容。',

            'settings.hotkeys.title': '快捷键',
            'settings.hotkeys.stack': '组合键',
            'settings.hotkeys.stackDesc': '逐个按下按键，再一次发出去。适合本机会先截获的组合，例如 Ctrl + Alt + Del。',
            'settings.hotkeys.stackEnable': '启用组合键',
            'settings.hotkeys.toggleKey': '组合键切换键',
            'settings.hotkeys.toggleKeyDesc': '用来进入组合键模式并发送的按键。建议选一个平时很少用的键。',
            'settings.hotkeys.key.rightShift': '右 Shift',
            'settings.hotkeys.key.rightCtrl': '右 Ctrl',
            'settings.hotkeys.key.rightAlt': '右 Alt',
            'settings.hotkeys.key.menu': '菜单键',
            'settings.hotkeys.longPress': '组合键长按时间',
            'settings.hotkeys.longPressDesc': '按住切换键多久后进入组合键模式。设为 0 则关闭长按，短按就会进入。',

            'settings.advanced.title': '高级',
            'settings.advanced.baud': 'HID 波特率',
            'settings.advanced.baudDesc': '与 CH9329 HID 芯片通信时使用的波特率。',
            'settings.advanced.reset': '重置 HID 设备',
            'settings.advanced.resetDesc': '键盘或鼠标没有响应时，重置远端 HID。',
            'settings.advanced.resetBtn': '重置 HID',
            'settings.advanced.save': '保存到浏览器本地存储',
            'settings.advanced.saveDesc': '是否把设置保存在浏览器的本地存储中。',
            'settings.advanced.saveEnable': '保存设置到本地存储',
            'settings.advanced.clear': '清除配置',
            'settings.advanced.clearDesc': '清除本地保存的全部设置，并恢复为初始状态（页面将刷新）。',
            'settings.advanced.clearBtn': '清除配置并恢复初始',
            'settings.advanced.clearConfirmDesc': '将断开串口、清除本地设置与自动连接记录，并刷新页面。此操作不可撤销。',
            'settings.advanced.clearConfirmAction': '确认清除',
            'settings.advanced.clearFailed': '清除配置失败',
            'settings.advanced.clearDone': '已恢复初始配置，正在刷新…',
            'settings.storage.clearedToast': '已清除浏览器中保存的设置',
            'settings.storage.enabledToast': '设置将保存到浏览器本地存储',

            'serial.notConnected': '请先连接串口',
            'serial.rtsFailed': '切换 USB 端口失败',
            'serial.openFailed': '串口打开失败：{error}',
            'serial.retry': '请重试',
            'serial.autoConnected': '已自动连接上次串口',
            'serial.autoConnectedPath': '已自动连接 {path}',
            'serial.reconnecting': '正在以波特率 {baudrate} 重新连接…',
            'serial.reconnectOk': '已以波特率 {baudrate} 重新连接',
            'serial.reconnectFailed': '重新连接失败，请手动选择串口',
            'serial.reconnectFailedReload': '重新连接失败，请刷新页面后再试。',
            'serial.deviceTitle': 'USB 串口设备',
            'serial.systemMeta': '系统串口 · 点击连接',
            'serial.portFallback': '串口',
            'serial.authorizedTitle': '已授权串口',
            'serial.clickToConnect': '点击连接',
            'serial.vidPidOnly': '仅支持 USB-KVM 串口 (VID 6790 / PID 29987)',

            'hid.softResetOk': '已发送 HID 软复位。',
            'hid.resetFailed': '重置 HID 失败：{error}',

            'stacked.title': '组合键',
            'stacked.empty': '按下要组合的键…',
            'stacked.hint': '切换键：发送 · Backspace：撤销 · Esc：取消',
            'stacked.limit': '最多叠加 {count} 个非修饰键',

            'kbd.hint': '屏幕键盘（拖动标题栏移动）',
            'kbd.hold': '按住',
            'kbd.holdTitleOn': '按住模式：开（点击按键以按住或松开）',
            'kbd.holdTitleOff': '按住模式：关',
            'kbd.holdLimit': '最多同时按住 {count} 个键',

            'media.noAccess': '无法访问媒体设备：{error}',

            'term.noSerial': '校准前请先连接串口（菜单中的键盘图标）',
            'term.noVideo': '没有可用的视频画面',
            'term.calibrateConfirm': '终端校准会在远程机器上输入两条短命令。\n\n请确认远程机器已处于 Linux shell 提示符（例如 TTY 控制台）后再继续。',

            'video.deviceUnavailable': '所选视频设备已不可用，已改回自动检测。',
            'video.vidPidUncertain': '无法确认采集设备的 VID:PID。如果设备不对，请断开其他采集设备后刷新页面。',
            'video.modeFallback': '未能使用所选模式，已回退到 {mode}',

            'settings.kbm.toast.invertOn': '已反转滚轮方向',
            'settings.kbm.toast.invertOff': '滚轮方向已恢复',
            'settings.kbm.toast.relativeOn': '已开启相对鼠标',
            'settings.kbm.toast.absoluteOn': '已开启绝对鼠标',
            'settings.kbm.toast.ctrlCmdOn': '已开启 Ctrl 与 Win键 互换',
            'settings.kbm.toast.ctrlCmdOff': '已关闭 Ctrl 与 Win键 互换',
            'settings.kbm.toast.askPasteOn': '已开启粘贴时询问',
            'settings.kbm.toast.askPasteOff': '已关闭粘贴时询问',
            'settings.kbm.toast.jigglerOn': '已开启鼠标防休眠（空闲 30 秒后生效）',
            'settings.kbm.toast.jigglerOff': '已关闭鼠标防休眠',
            'settings.display.toast.sharpeningOn': '已开启图像锐化',
            'settings.display.toast.sharpeningOff': '已关闭图像锐化',

            'toast.noVideo': '当前没有视频画面',
            'toast.screenshotSaved': '截图已保存',
            'toast.screenshotSaveFailed': '保存截图失败',
            'toast.screenshotDownloading': '截图已开始下载',

            'toast.screenshotFailed': '截图出错',
            'toast.ocrPanelNotReady': '识别面板尚未加载完成',

            'common.cancel': '取消',
            'common.close': '关闭',
            'common.clear': '清空',
            'common.send': '发送',
            'common.confirm': '确定',
            'common.copy': '复制',
            'common.paste': '粘贴',
            'common.cut': '剪切',
            'common.undo': '撤销',
            'common.redo': '重做',
            'common.selectAll': '全选',
            'common.find': '查找',
            'common.save': '保存',
            'common.print': '打印',
            'common.refresh': '刷新',
            'common.rename': '重命名',

            'paste.title': '粘贴到远端',
            'paste.placeholder': '输入要发送到远端的文字…',
            'paste.cancelled': '已取消粘贴',
            'paste.empty': '没有可发送的文字',
            'paste.hidNotConnected': 'HID 未连接',
            'paste.etaConfirm': '发送这些文字大约需要 {seconds} 秒。要继续吗？',
            'paste.sent': '已发送 {count} 个字符',
            'paste.sentSkipped': '已发送 {count} 个字符，跳过了 {skipped} 个不支持的字符',
            'paste.clipboardUnreadable': '无法读取剪贴板',
            'paste.confirmTitle': '粘贴操作',
            'paste.confirmBody': '你按下了 <strong>Ctrl+V</strong>。要怎么处理？',
            'paste.confirmCtrlV': '<strong>向远端发送 Ctrl+V：</strong>只发送这个快捷键（远端会使用它自己的剪贴板）',
            'paste.confirmContent': '<strong>发送剪贴板内容：</strong>把读到的文字逐字输入到远端（{count} 个字符）',
            'paste.confirmHint': '提示：如果总是只发送 Ctrl+V，可以在设置里关闭这项确认。',
            'paste.sendCtrlV': '向远端发送 Ctrl+V',
            'paste.sendClipboard': '发送剪贴板内容',
            'paste.sentCtrlV': '已向远端发送 {label}',
            'paste.failedCtrlV': '发送 {label} 失败',

            'copy.hint': '按住并拖动，框选要识别的区域',
            'copy.langLabel': '识别语言',
            'copy.langTerminal': '终端（精确，需校准）',
            'copy.resultTitle': '识别结果',
            'copy.preparing': '正在准备识别…',
            'copy.placeholder': '识别结果会显示在这里…',
            'copy.trim': '去掉空格（适合中日韩文字）',
            'copy.status.core': '正在加载识别引擎',
            'copy.status.init': '正在初始化识别引擎',
            'copy.status.lang': '正在加载语言数据',
            'copy.status.api': '正在初始化',
            'copy.status.ocr': '正在识别文字',
            'copy.status.loadingEngine': '正在加载识别引擎…',
            'copy.status.recognizing': '正在识别文字…',
            'copy.status.progress': '（{percent}%）',
            'copy.toast.captureFailed': '无法截取选中区域',
            'copy.toast.noText': '选中区域没有识别到文字',
            'copy.toast.failed': '识别失败：{error}',
            'copy.toast.nothingToCopy': '没有可复制的内容',
            'copy.toast.copied': '已复制到剪贴板',
            'copy.lang.eng': '英语',
            'copy.lang.chi_sim': '简体中文',
            'copy.lang.chi_tra': '繁体中文',
            'copy.lang.jpn': '日语',
            'copy.lang.kor': '韩语',
            'copy.lang.fra': '法语',
            'copy.lang.deu': '德语',
            'copy.lang.spa': '西班牙语',
            'copy.lang.por': '葡萄牙语',
            'copy.lang.ita': '意大利语',
            'copy.lang.rus': '俄语',
            'copy.lang.ara': '阿拉伯语',
            'copy.lang.hin': '印地语',
            'copy.lang.tha': '泰语',
            'copy.lang.vie': '越南语',
            'copy.lang.nld': '荷兰语',
            'copy.lang.pol': '波兰语',
            'copy.lang.tur': '土耳其语',
            'copy.lang.ukr': '乌克兰语',
            'copy.lang.swe': '瑞典语',

            'sr.title': '录屏',
            'sr.record': '录制',
            'sr.area': '选择区域',
            'sr.stop': '停止',
            'sr.save': '保存',
            'sr.processing': '正在处理录像…',
            'sr.recordThisArea': '录制此区域',
            'sr.warnTitle': '开始录制前',
            'sr.warnBody': '采集卡画面会直接在浏览器里录成 <strong>WebM</strong> 文件。<br><br>录制过程中<strong>调整浏览器窗口大小</strong>会<strong>自动停止录制</strong>，以免文件损坏。点「停止」之前请不要改变窗口大小。',
            'sr.startRecording': '开始录制',
            'sr.badgeArea': '● 区域录制',
            'sr.badgeFull': '● 全画面录制',
            'sr.toastReady': '录像已就绪，点击<b>保存</b>下载。',
            'sr.toastResizeStop': '窗口大小已改变，录制已自动停止。',
            'sr.toastStarted': '已开始录制',
            'sr.toastNoVideo': '当前没有视频画面。',
            'sr.toastCaptureFailed': '无法采集画面：{error}',
            'sr.toastDownloading': '录像已开始下载。',
            'sr.toastCanvasFailed': '无法采集画布：{error}',

            'quick.title': '快捷键',
            'quick.secWindows': 'Windows 快捷键',
            'quick.secMacos': 'macOS 快捷键',
            'quick.secScreenshot': '截图快捷键',
            'quick.secCommon': '常用快捷键',
            'quick.secLinux': 'Linux 快捷键',
            'quick.notConnected': 'KVM 未连接',
            'quick.hidNotConnected': 'HID 未连接',
            'quick.sent': '快捷键已发送',
            'quick.sendFailed': '发送快捷键失败',
            'hk.security': '安全选项',
            'hk.snip': '截图工具',
            'hk.lockComputer': '锁定电脑',
            'hk.showDesktop': '显示桌面',
            'hk.explorer': '资源管理器',
            'hk.run': '运行',
            'hk.taskManager': '任务管理器',
            'hk.closeWindow': '关闭窗口',
            'hk.quitApp': '退出应用',
            'hk.spotlight': '聚焦搜索',
            'hk.switchApps': '切换应用',
            'hk.forceQuit': '强制退出',
            'hk.hideWindow': '隐藏窗口',
            'hk.minimize': '最小化',
            'hk.dock': '显示/隐藏程序坞',
            'hk.fullScreen': '全屏',
            'hk.currentWindow': '当前窗口',
            'hk.macFullScreen': 'macOS 全屏',
            'hk.macRegion': 'macOS 区域',
            'hk.closeTab': '关闭标签页',
            'hk.terminal': '终端',
            'hk.lockScreen': '锁定屏幕',

            'assets.name.app': '界面资源',
            'assets.name.fomantic': 'UI 组件库',
            'assets.name.ocr': 'OCR 组件',
            'assets.downloading': '{name} 下载中 {percent}%',
            'assets.extracting': '{name} 解压中…',
            'assets.updateAvailable': '发现资源更新：{name}（{version}）',
            'assets.update': '更新',
            'assets.ignore': '忽略本次',
            'assets.download': '前往下载',
            'assets.shellUpdate': '发现桌面程序新版本 {version}',
            'assets.waitingOcr': 'OCR 组件尚未就绪，正在准备…',
            'assets.failed': '{name} 更新失败：{error}',
            'assets.retry': '重试',
            'assets.ocrDownloaded': 'OCR 组件下载成功'
        },

        en: {
            'menu.connectSerial': 'Connect Serial Port',
            'menu.ocr': 'OCR Region Selection',
            'menu.paste': 'Paste to Remote',
            'menu.hotkeys': 'Quick Access Hotkeys',
            'menu.screenshot': 'Take Screenshot',
            'menu.record': 'Screen Recording',
            'menu.onscreenKeyboard': 'Toggle On-Screen Keyboard',
            'menu.fullscreen': 'Fullscreen',
            'menu.reload': 'Reload Page',
            'menu.ctrlCmd': 'Swap Ctrl and Cmd keys',
            'menu.usbRoute': 'USB routing: LOCAL (connect serial first)',
            'menu.settings': 'Settings',
            'menu.disconnected': 'Not connected',
            'menu.connected': 'Connected',

            'warn.alt': 'Browser notice',
            'warn.title': 'Browser Not Supported',
            'warn.requires': 'This application needs <strong>Chrome</strong>, <strong>Edge</strong> or another <strong>Chromium-based browser</strong> to work properly.',
            'warn.serial': 'The current browser does not support the Web Serial API, so USB HID communication is unavailable.',
            'warn.unsupported': 'Firefox and Safari are currently <strong>not supported</strong>.',
            'warn.continue': 'Continue Anyway',

            'overlay.noSignal': 'HDMI capture card connected but no video stream is received',

            'connect.step1': 'Connect the USB-KVM device to the computer as shown above, and take care to tell the local side from the target side.',
            'connect.step2': 'Switchable USB-A — toggle between both sides with the USB→LOCAL button in the top bar.',
            'connect.step3': 'After clicking Start, allow access to the capture card\'s camera and microphone.',
            'connect.start': 'Start',
            'connect.dontShow': 'Don\'t show again',

            'serial.title': 'Connect Serial Port',
            'serial.hint': 'Select the serial port that belongs to the USB-KVM.<br>Click Refresh to re-enumerate the ports on this machine.',
            'serial.empty': 'No serial port detected. Plug in the device and refresh.',
            'serial.refresh': 'Refresh List',
            'serial.cancel': 'Cancel',
            'serial.initRemoteHid': 'Initializing remote HID…',

            'settings.menu.display': 'Display',
            'settings.menu.audio': 'Audio',
            'settings.menu.keyboardMouse': 'Keyboard & Mouse',
            'settings.menu.hotkeys': 'Hotkeys',
            'settings.menu.advanced': 'Advanced',
            'settings.menu.about': 'About',

            'settings.lang.label': 'Language',
            'settings.lang.desc': 'Follow the system language by default, or choose one explicitly.',
            'settings.lang.auto': 'Follow system',
            'settings.lang.zh': '简体中文',
            'settings.lang.en': 'English',

            'settings.display.title': 'Display',
            'settings.display.theme': 'Theme',
            'settings.display.themeEnable': 'Enable dark theme',
            'settings.display.videoDevice': 'Video Input Device',
            'settings.display.videoDeviceDesc': 'Pick the matching HDMI capture device; leave it on auto-detect unless more than one is connected.',
            'settings.display.autoDetect': 'Auto-detect',
            'settings.display.apply': 'Apply',
            'settings.display.cancel': 'Cancel',
            'settings.display.resolution': 'Resolution',
            'settings.display.resolutionDesc': 'Capture output resolution@frame rate. Keep Auto unless the picture fails to appear; lowering it reduces the USB link bitrate.',
            'settings.display.auto': 'Auto',
            'settings.display.captureProps': 'Capture Properties',
            'settings.display.capturePropsDesc': 'Information about the current capture device.',
            'settings.display.loading': 'Loading…',
            'settings.display.fullscreen': 'Fullscreen',
            'settings.display.fullscreenDesc': 'Enter or exit browser fullscreen mode.',
            'settings.display.toggleFullscreen': 'Toggle Fullscreen',
            'settings.display.sharpening': 'Image Sharpening',
            'settings.display.sharpeningDesc': 'Recommended when the remote screen is a terminal. Uses WebGL where available and does not reduce the frame rate.',
            'settings.display.sharpeningEnable': 'Enable image sharpening',
            'settings.display.terminal': 'Terminal Mode',
            'settings.display.terminalDesc': 'Rebuilds the remote text console from the video stream and overlays it as crisp, selectable text. Calibrate once while the remote is at a Linux shell prompt. Cannot be combined with image sharpening.',
            'settings.display.terminalEnable': 'Enable terminal mode',
            'settings.display.terminalScaleToFit': 'Scale to fit window (enlarge the terminal area to fill the window)',
            'settings.display.terminalNotCalibrated': 'Not calibrated',
            'settings.display.calibrate': 'Calibrate',
            'settings.display.clearCalibration': 'Clear calibration',
            'settings.display.resolutionTitle': 'Resolution@frame rate',
            'settings.display.props.resolution': 'Resolution',
            'settings.display.props.fps': 'Frame rate',
            'settings.display.props.device': 'Device',
            'settings.display.props.deviceId': 'Device ID',
            'settings.display.props.groupId': 'Group ID',
            'settings.display.props.aspectRatio': 'Aspect ratio',
            'settings.display.props.maxResolution': 'Max resolution',
            'settings.display.props.maxFps': 'Max frame rate',
            'settings.display.props.status': 'Status',
            'settings.display.props.noVideo': 'No video feed',
            'settings.display.props.live': 'Capturing',
            'settings.display.props.ended': 'Ended',
            'settings.display.toast.noDevice': 'MS2109 video capture device not found. Connect it and try again.',
            'settings.display.toast.revertedAuto': 'Video input reverted to auto-detect',
            'settings.display.toast.deviceUpdated': 'Video input device updated',
            'settings.display.autoDetectWith': 'Auto-detect ({name})',
            'settings.display.autoDetectNone': 'Auto-detect (no capture device found)',
            'settings.display.deviceFallback': 'Video device {index}',
            'settings.display.deviceUnnamed': 'Unnamed device',
            'settings.display.preview.noDevice': 'No capture device detected.',
            'settings.display.preview.inUse': 'Currently feeding the KVM picture.',
            'settings.display.preview.opening': 'Opening preview…',
            'settings.display.preview.hint': 'This is only a preview — the KVM picture switches after you click Apply.',
            'settings.display.preview.failed': 'Unable to open this device for preview; another application may be using it.',
            'settings.display.startFailed': 'Unable to start video capture. Check the device connection or pick another resolution / frame rate.',
            'settings.display.reapplying': 'Restarting capture with the selected resolution@frame rate…',

            'settings.audio.title': 'Audio',
            'settings.audio.enable': 'Enable audio',
            'settings.audio.enableDesc': 'Turn the remote audio on or off.',
            'settings.audio.gain': 'Extra Gain',
            'settings.audio.gainDesc': 'Adjusts the level when the capture card audio is too quiet or too loud. 1.0x is the original level; below 1.0x attenuates and above 1.0x amplifies. Excessive gain may clip or distort.',
            'settings.audio.toast.on': 'Audio on',
            'settings.audio.toast.off': 'Audio off',
            'settings.kbm.toast.cursorOn': 'Local cursor shown',
            'settings.kbm.toast.cursorOff': 'Local cursor hidden',
            'settings.kbm.toast.circleOn': 'Circular cursor enabled',
            'settings.kbm.toast.circleOff': 'Default cursor restored',

            'settings.kbm.title': 'Keyboard & Mouse',
            'settings.kbm.showCursor': 'Show Local Cursor',
            'settings.kbm.showCursorDesc': 'Whether to draw the local mouse pointer over the remote screen.',
            'settings.kbm.circleCursor': 'Circular Cursor',
            'settings.kbm.circleCursorDesc': 'Replace the page cursor with a circle.',
            'settings.kbm.invertScroll': 'Invert Scroll',
            'settings.kbm.invertScrollDesc': 'Reverse the scroll direction on the remote screen.',
            'settings.kbm.relativeMouse': 'Relative Mouse',
            'settings.kbm.relativeMouseDesc': 'Enable or disable relative mouse mode.',
            'settings.kbm.relativeMouseMode': 'Relative mouse mode',
            'settings.kbm.sensitivity': 'Relative Mouse Sensitivity',
            'settings.kbm.sensitivityDesc': 'Adjust pointer sensitivity in relative mouse mode.',
            'settings.kbm.jiggler': 'Mouse Jiggler',
            'settings.kbm.jigglerDesc': 'Nudge the pointer after 30 s idle so the remote stays awake.',
            'settings.kbm.jigglerEnable': 'Enable mouse jiggler',
            'settings.kbm.askOnPaste': 'Ask On Paste',
            'settings.kbm.askOnPasteDesc': 'On Ctrl+V, ask whether to send the key to the remote or type the local clipboard text.',

            'settings.hotkeys.title': 'Hotkeys',
            'settings.hotkeys.stack': 'Key Combos',
            'settings.hotkeys.stackDesc': 'Queue keys and send them at once — useful for combos the local OS swallows, e.g. Ctrl + Alt + Del.',
            'settings.hotkeys.stackEnable': 'Enable key combos',
            'settings.hotkeys.toggleKey': 'Combo Toggle Key',
            'settings.hotkeys.toggleKeyDesc': 'The key that enters combo mode and sends. Pick one you rarely use.',
            'settings.hotkeys.key.rightShift': 'Right Shift',
            'settings.hotkeys.key.rightCtrl': 'Right Ctrl',
            'settings.hotkeys.key.rightAlt': 'Right Alt',
            'settings.hotkeys.key.menu': 'Menu key',
            'settings.hotkeys.longPress': 'Combo Long-Press Delay',
            'settings.hotkeys.longPressDesc': 'How long to hold the toggle key before entering combo mode. 0 disables long-press, so a tap enters it.',

            'settings.advanced.title': 'Advanced',
            'settings.advanced.baud': 'HID Baud Rate',
            'settings.advanced.baudDesc': 'Baud rate used to talk to the CH9329 HID chip.',
            'settings.advanced.reset': 'Reset HID Device',
            'settings.advanced.resetDesc': 'Reset the remote HID when the keyboard or mouse stops responding.',
            'settings.advanced.resetBtn': 'Reset HID',
            'settings.advanced.save': 'Save to Local Storage',
            'settings.advanced.saveDesc': 'Whether settings are stored in the browser local storage.',
            'settings.advanced.saveEnable': 'Save settings to local storage',
            'settings.advanced.clear': 'Clear Configuration',
            'settings.advanced.clearDesc': 'Remove all locally saved settings and restore defaults (the page will reload).',
            'settings.advanced.clearBtn': 'Clear Configuration and Reset',
            'settings.advanced.clearConfirmDesc': 'This disconnects the serial port, removes local settings and the auto-connect record, then reloads the page. This cannot be undone.',
            'settings.advanced.clearConfirmAction': 'Clear and Reset',
            'settings.advanced.clearFailed': 'Failed to clear the configuration',
            'settings.advanced.clearDone': 'Default configuration restored, reloading…',
            'settings.storage.clearedToast': 'Saved settings cleared from this browser',
            'settings.storage.enabledToast': 'Settings will be saved to browser local storage',

            'serial.notConnected': 'Connect a serial port first',
            'serial.rtsFailed': 'Failed to switch the USB port',
            'serial.openFailed': 'Failed to open the serial port: {error}',
            'serial.retry': 'please try again',
            'serial.autoConnected': 'Reconnected to the last serial port',
            'serial.autoConnectedPath': 'Reconnected to {path}',
            'serial.reconnecting': 'Reconnecting at {baudrate} baud…',
            'serial.reconnectOk': 'Reconnected at {baudrate} baud',
            'serial.reconnectFailed': 'Reconnect failed, pick the serial port manually',
            'serial.reconnectFailedReload': 'Reconnect failed, refresh the page and try again.',
            'serial.deviceTitle': 'USB Serial Device',
            'serial.systemMeta': 'System port · click to connect',
            'serial.portFallback': 'Serial port',
            'serial.authorizedTitle': 'Authorized ports',
            'serial.clickToConnect': 'Click to connect',
            'serial.vidPidOnly': 'Only USB-KVM serial ports are supported (VID 6790 / PID 29987)',

            'hid.softResetOk': 'HID soft reset sent.',
            'hid.resetFailed': 'Failed to reset the HID: {error}',

            'stacked.title': 'Stacked Keys',
            'stacked.empty': 'Press the keys to combine…',
            'stacked.hint': 'Toggle key: send · Backspace: undo · Esc: cancel',
            'stacked.limit': 'At most {count} non-modifier keys can be stacked',

            'kbd.hint': 'On-screen keyboard (drag the title bar to move)',
            'kbd.hold': 'Hold',
            'kbd.holdTitleOn': 'Hold mode: on (click a key to hold or release it)',
            'kbd.holdTitleOff': 'Hold mode: off',
            'kbd.holdLimit': 'At most {count} keys can be held at once',

            'media.noAccess': 'Unable to access media devices: {error}',

            'term.noSerial': 'Connect the keyboard serial port (keyboard icon in the menu) before calibrating',
            'term.noVideo': 'No video stream available',
            'term.calibrateConfirm': 'Terminal calibration types two short commands on the remote machine.\n\nMake sure the remote machine is at a Linux shell prompt (for example a TTY console) before continuing.',

            'video.deviceUnavailable': 'The selected video device is no longer available; reverted to auto-detect.',
            'video.vidPidUncertain': 'The VID:PID of the capture device could not be confirmed. If this is the wrong device, unplug the other capture devices and reload the page.',
            'video.modeFallback': 'The selected mode could not be used; fell back to {mode}',

            'settings.kbm.toast.invertOn': 'Scroll wheel direction inverted',
            'settings.kbm.toast.invertOff': 'Scroll wheel direction restored',
            'settings.kbm.toast.relativeOn': 'Relative mouse enabled',
            'settings.kbm.toast.absoluteOn': 'Absolute mouse enabled',
            'settings.kbm.toast.ctrlCmdOn': 'Ctrl and Cmd swapped',
            'settings.kbm.toast.ctrlCmdOff': 'Ctrl and Cmd restored',
            'settings.kbm.toast.askPasteOn': 'Ask before pasting enabled',
            'settings.kbm.toast.askPasteOff': 'Ask before pasting disabled',
            'settings.kbm.toast.jigglerOn': 'Mouse jiggler enabled (starts after 30s idle)',
            'settings.kbm.toast.jigglerOff': 'Mouse jiggler disabled',
            'settings.display.toast.sharpeningOn': 'Image sharpening enabled',
            'settings.display.toast.sharpeningOff': 'Image sharpening disabled',

            'toast.noVideo': 'No video signal right now',
            'toast.screenshotSaved': 'Screenshot saved',
            'toast.screenshotSaveFailed': 'Failed to save the screenshot',
            'toast.screenshotDownloading': 'Screenshot download started',

            'toast.screenshotFailed': 'Screenshot failed',
            'toast.ocrPanelNotReady': 'OCR panel is not ready yet',

            'common.cancel': 'Cancel',
            'common.close': 'Close',
            'common.clear': 'Clear',
            'common.send': 'Send',
            'common.confirm': 'OK',
            'common.copy': 'Copy',
            'common.paste': 'Paste',
            'common.cut': 'Cut',
            'common.undo': 'Undo',
            'common.redo': 'Redo',
            'common.selectAll': 'Select All',
            'common.find': 'Find',
            'common.save': 'Save',
            'common.print': 'Print',
            'common.refresh': 'Refresh',
            'common.rename': 'Rename',

            'paste.title': 'Paste to Remote',
            'paste.placeholder': 'Type the text to send to the remote…',
            'paste.cancelled': 'Paste cancelled',
            'paste.empty': 'Nothing to send',
            'paste.hidNotConnected': 'HID not connected',
            'paste.etaConfirm': 'Typing this text will take about {seconds} seconds. Continue?',
            'paste.sent': 'Sent {count} characters',
            'paste.sentSkipped': 'Sent {count} characters, skipped {skipped} unsupported characters',
            'paste.clipboardUnreadable': 'Unable to read the clipboard',
            'paste.confirmTitle': 'Paste',
            'paste.confirmBody': 'You pressed <strong>Ctrl+V</strong>. What would you like to do?',
            'paste.confirmCtrlV': '<strong>Send Ctrl+V to the remote:</strong> send the key only (the remote uses its own clipboard)',
            'paste.confirmContent': '<strong>Send the clipboard text:</strong> type the text to the remote character by character ({count} characters)',
            'paste.confirmHint': 'Tip: if you always want to send Ctrl+V only, turn this prompt off in Settings.',
            'paste.sendCtrlV': 'Send Ctrl+V to Remote',
            'paste.sendClipboard': 'Send Clipboard Content',
            'paste.sentCtrlV': 'Sent {label} to the remote',
            'paste.failedCtrlV': 'Failed to send {label}',

            'copy.hint': 'Click and drag to select the area to recognize',
            'copy.langLabel': 'OCR Language',
            'copy.langTerminal': 'Terminal (exact, needs calibration)',
            'copy.resultTitle': 'OCR Result',
            'copy.preparing': 'Preparing recognition…',
            'copy.placeholder': 'Recognized text will appear here…',
            'copy.trim': 'Remove spaces (good for CJK text)',
            'copy.status.core': 'Loading OCR engine',
            'copy.status.init': 'Initializing OCR engine',
            'copy.status.lang': 'Loading language data',
            'copy.status.api': 'Initializing',
            'copy.status.ocr': 'Recognizing text',
            'copy.status.loadingEngine': 'Loading OCR engine…',
            'copy.status.recognizing': 'Recognizing text…',
            'copy.status.progress': ' ({percent}%)',
            'copy.toast.captureFailed': 'Could not capture the selected area',
            'copy.toast.noText': 'No text detected in the selected area',
            'copy.toast.failed': 'Recognition failed: {error}',
            'copy.toast.nothingToCopy': 'Nothing to copy',
            'copy.toast.copied': 'Copied to clipboard',
            'copy.lang.eng': 'English',
            'copy.lang.chi_sim': 'Chinese (Simplified)',
            'copy.lang.chi_tra': 'Chinese (Traditional)',
            'copy.lang.jpn': 'Japanese',
            'copy.lang.kor': 'Korean',
            'copy.lang.fra': 'French',
            'copy.lang.deu': 'German',
            'copy.lang.spa': 'Spanish',
            'copy.lang.por': 'Portuguese',
            'copy.lang.ita': 'Italian',
            'copy.lang.rus': 'Russian',
            'copy.lang.ara': 'Arabic',
            'copy.lang.hin': 'Hindi',
            'copy.lang.tha': 'Thai',
            'copy.lang.vie': 'Vietnamese',
            'copy.lang.nld': 'Dutch',
            'copy.lang.pol': 'Polish',
            'copy.lang.tur': 'Turkish',
            'copy.lang.ukr': 'Ukrainian',
            'copy.lang.swe': 'Swedish',

            'sr.title': 'Screen Recording',
            'sr.record': 'Record',
            'sr.area': 'Select Area',
            'sr.stop': 'Stop',
            'sr.save': 'Save',
            'sr.processing': 'Processing recording…',
            'sr.recordThisArea': 'Record This Area',
            'sr.warnTitle': 'Before You Start',
            'sr.warnBody': 'The capture card picture is recorded directly in the browser as a <strong>WebM</strong> file.<br><br>Resizing the browser window while recording <strong>stops the recording automatically</strong> to avoid a corrupt file. Please do not resize the window before clicking Stop.',
            'sr.startRecording': 'Start Recording',
            'sr.badgeArea': '● Area recording',
            'sr.badgeFull': '● Full-screen recording',
            'sr.toastReady': 'Recording is ready — click <b>Save</b> to download.',
            'sr.toastResizeStop': 'The window was resized, so the recording stopped automatically.',
            'sr.toastStarted': 'Recording started',
            'sr.toastNoVideo': 'No video feed right now.',
            'sr.toastCaptureFailed': 'Unable to capture the picture: {error}',
            'sr.toastDownloading': 'Download started.',
            'sr.toastCanvasFailed': 'Unable to capture the canvas: {error}',

            'quick.title': 'Hotkeys',
            'quick.secWindows': 'Windows Hotkeys',
            'quick.secMacos': 'macOS Hotkeys',
            'quick.secScreenshot': 'Screenshot Hotkeys',
            'quick.secCommon': 'Common Hotkeys',
            'quick.secLinux': 'Linux Hotkeys',
            'quick.notConnected': 'KVM not connected',
            'quick.hidNotConnected': 'HID not connected',
            'quick.sent': 'Hotkey sent',
            'quick.sendFailed': 'Failed to send the hotkey',
            'hk.security': 'Security Options',
            'hk.snip': 'Snipping Tool',
            'hk.lockComputer': 'Lock Computer',
            'hk.showDesktop': 'Show Desktop',
            'hk.explorer': 'File Explorer',
            'hk.run': 'Run',
            'hk.taskManager': 'Task Manager',
            'hk.closeWindow': 'Close Window',
            'hk.quitApp': 'Quit App',
            'hk.spotlight': 'Spotlight',
            'hk.switchApps': 'Switch Apps',
            'hk.forceQuit': 'Force Quit',
            'hk.hideWindow': 'Hide Window',
            'hk.minimize': 'Minimize',
            'hk.dock': 'Show/Hide Dock',
            'hk.fullScreen': 'Full Screen',
            'hk.currentWindow': 'Current Window',
            'hk.macFullScreen': 'macOS Full Screen',
            'hk.macRegion': 'macOS Region',
            'hk.closeTab': 'Close Tab',
            'hk.terminal': 'Terminal',
            'hk.lockScreen': 'Lock Screen',

            'assets.name.app': 'Interface assets',
            'assets.name.fomantic': 'UI library',
            'assets.name.ocr': 'OCR component',
            'assets.downloading': 'Downloading {name} {percent}%',
            'assets.extracting': 'Extracting {name}…',
            'assets.updateAvailable': 'Asset update available: {name} ({version})',
            'assets.update': 'Update',
            'assets.ignore': 'Skip this version',
            'assets.download': 'Download',
            'assets.shellUpdate': 'New desktop app version {version} is available',
            'assets.waitingOcr': 'OCR component is not ready yet, preparing…',
            'assets.failed': '{name} update failed: {error}',
            'assets.retry': 'Retry',
            'assets.ocrDownloaded': 'OCR component downloaded successfully'
        }
    };

    var mode = 'auto';   // 'auto' | 'zh' | 'en'
    var lang = FALLBACK;
    var missing = {};

    function readStored() {
        try {
            var v = localStorage.getItem(STORAGE_KEY);
            if (v === 'zh' || v === 'en' || v === 'auto') { return v; }
        } catch (e) { /* 隐私模式等，忽略 */ }
        return 'auto';
    }

    function detect() {
        var list = navigator.languages || [navigator.language || ''];
        for (var i = 0; i < list.length; i++) {
            if (/^zh\b|^zh-/i.test(list[i])) { return 'zh'; }
        }
        return list.some(function (l) { return /^zh/i.test(l); }) ? 'zh' : 'en';
    }

    function t(key, params) {
        var table = DICT[lang] || DICT[FALLBACK];
        var text = table[key];
        if (text === undefined) {
            missing[key] = true;
            text = DICT[FALLBACK][key];
        }
        if (text === undefined) { return key; }
        if (params) {
            text = text.replace(/\{(\w+)\}/g, function (m, name) {
                return params[name] !== undefined ? params[name] : m;
            });
        }
        return text;
    }

    function applyAttrs(el) {
        var spec = el.getAttribute('data-i18n-attr');
        if (!spec) { return; }
        spec.split(',').forEach(function (pair) {
            var bits = pair.split(':');
            var attr = (bits[0] || '').trim();
            var key = (bits[1] || '').trim();
            if (attr && key) { el.setAttribute(attr, t(key)); }
        });
    }

    function apply(root) {
        root = root || document;
        var nodes = root.querySelectorAll('[data-i18n]');
        for (var i = 0; i < nodes.length; i++) {
            nodes[i].textContent = t(nodes[i].getAttribute('data-i18n'));
        }
        var htmlNodes = root.querySelectorAll('[data-i18n-html]');
        for (var j = 0; j < htmlNodes.length; j++) {
            htmlNodes[j].innerHTML = t(htmlNodes[j].getAttribute('data-i18n-html'));
        }
        var attrNodes = root.querySelectorAll('[data-i18n-attr]');
        for (var k = 0; k < attrNodes.length; k++) {
            applyAttrs(attrNodes[k]);
        }
        var select = root.querySelector ? root.querySelector('#languageDropdown') : null;
        if (select) { select.value = mode; }
        var versionEl = document.getElementById('aboutVersion');
        if (versionEl) {
            var ver = (global.DezKVMDesktop && global.DezKVMDesktop.version) || '';
            versionEl.textContent = ver ? ' v' + ver : '';
        }
        document.documentElement.setAttribute('lang', lang === 'zh' ? 'zh-CN' : 'en');
    }

    function setLang(next) {
        if (next !== 'zh' && next !== 'en' && next !== 'auto') { next = 'auto'; }
        mode = next;
        lang = next === 'auto' ? detect() : next;
        try { localStorage.setItem(STORAGE_KEY, next); } catch (e) { /* 忽略 */ }
        apply(document);
        try {
            document.dispatchEvent(new CustomEvent('i18n:change', { detail: { lang: lang, mode: mode } }));
        } catch (e) { /* 老浏览器 */ }
    }

    function init() {
        mode = readStored();
        lang = mode === 'auto' ? detect() : mode;
        apply(document);
        // 设置面板等片段是异步 .load() 进来的，加载完需要再刷一次
        if (global.jQuery) {
            global.jQuery(document).ajaxComplete(function () {
                apply(document);
            });
        }
        // 下拉框切换（元素随后才出现，所以用事件委托）
        document.addEventListener('change', function (ev) {
            var el = ev.target;
            if (el && el.id === 'languageDropdown') { setLang(el.value); }
        });
    }

    global.I18N = {
        t: t,
        apply: apply,
        setLang: setLang,
        detect: detect,
        get lang() { return lang; },
        get mode() { return mode; },
        // 开发期排查：返回英文词典里缺失的 key
        missingKeys: function () { return Object.keys(missing); }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})(window);
