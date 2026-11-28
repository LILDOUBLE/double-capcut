# DoubleFilm Concat GUI 驱动：UIA + mouse_event（JSON lines 协议，stdin/stdout）
# 背景：本机程序化鼠标注入 SetCursorPos/SendInput 失效；mouse_event(ABSOLUTE) 实测可达 Slint。
# 欢迎页(项目未打开) 与 编辑器：卡片点击原生打开项目、文件->关闭项目 返回欢迎页；
# RPC 远程打开的项目 GUI 不开编辑器（会弹"远程 API 打开"提示），所以打开一律走本驱动。
import sys, json, time, ctypes
import ctypes.wintypes

try:
    ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
except Exception:
    pass

import uiautomation as ua  # noqa: E402

user32 = ctypes.windll.user32
ADMIN = bool(ctypes.windll.shell32.IsUserAnAdmin())


def log(*a):
    print('[uia-host]', *a, file=sys.stderr, flush=True)


def find_engine(hwnd=None):
    if hwnd:
        try:
            h = int(hwnd)
            if user32.IsWindow(h):
                return ua.ControlFromHandle(h), h
        except Exception:
            pass
    # UIA 根窗口枚举可能不含该引擎窗口（弹窗样式被过滤），用 EnumWindows 兜底再包 UIA 控件
    found = []
    EnumProc = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
    def _cb(h, lparam):
        # 不按可见性过滤：切出剪辑页时窗口只是 SW_HIDE，UIA 照常可用，raise 会负责显示。
        t = ctypes.create_unicode_buffer(32)
        user32.GetWindowTextW(h, t, 32)
        if t.value == 'Concat':
            found.append(h)
        return True
    user32.EnumWindows(EnumProc(_cb), 0)
    for h in found:
        try:
            return ua.ControlFromHandle(h), h
        except Exception:
            continue
    return None, None


def click_phys(px, py):
    pw = max(1, user32.GetSystemMetrics(0))
    ph = max(1, user32.GetSystemMetrics(1))
    nx = int(px * 65535 / pw)
    ny = int(py * 65535 / ph)
    # mouse_event(dwFlags, dx, dy, mouseData, dwExtraInfo)：标志位在前，且 ABSOLUTE 每个事件都要带。
    user32.mouse_event(0x8000 | 0x0001, nx, ny, 0, 0)  # MOVE|ABSOLUTE
    time.sleep(0.06)
    user32.mouse_event(0x8000 | 0x0002, nx, ny, 0, 0)  # LBUTTONDOWN|ABSOLUTE
    time.sleep(0.06)
    user32.mouse_event(0x8000 | 0x0004, nx, ny, 0, 0)  # LBUTTONUP|ABSOLUTE


def click_rect(r):
    click_phys((r.left + r.right) / 2, (r.top + r.bottom) / 2)


def child_texts(w, limit=8):
    out = []
    try:
        for k in w.GetChildren():
            if k.Name:
                out.append(k.Name)
            if len(out) >= limit:
                break
    except Exception:
        pass
    return out


def state_of(w):
    names = child_texts(w)
    if '欢迎回来' in names:
        return {'state': 'welcome', 'project': None}
    if '文件' in names and '编辑' in names:
        project = None
        try:
            i = names.index('导出')
            if i + 1 < len(names):
                project = names[i + 1]
        except ValueError:
            pass
        return {'state': 'editor', 'project': project}
    return {'state': 'unknown', 'project': None}


def wait_state(w, want, timeout=6.0):
    t0 = time.time()
    while time.time() - t0 < timeout:
        s = state_of(w)
        if s['state'] == want:
            return s
        time.sleep(0.3)
    return state_of(w)


def raise_engine(hwnd):
    # keybd_event 打给前台窗口：必须真正把引擎设为前台，只置顶无效。
    # SetForegroundWindow 对后台进程可能失败；先发一个无副作用输入（原地移动）取得前台权。
    h = int(hwnd)
    # 与独立实测成功路径逐字一致的顺序：Show → SetForegroundWindow → SetWindowPos(TOPMOST)
    user32.ShowWindow(h, 5)
    user32.SetForegroundWindow(h)
    user32.SetWindowPos(h, -1, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010)
    time.sleep(0.3)


def close_project(w, hwnd):
    if state_of(w)['state'] != 'editor':
        return {'ok': True, 'how': 'not-open'}
    raise_engine(hwnd)
    try:
        wen = w.TextControl(Name='文件', searchDepth=8, searchWaitTime=2)
    except Exception:
        return {'ok': False, 'reason': 'no-file-menu'}
    click_rect(wen.BoundingRectangle)
    time.sleep(0.6)
    try:
        c = w.TextControl(Name='关闭项目', searchDepth=8, searchWaitTime=2)
    except Exception:
        user32.keybd_event(0x1B, 0, 0, 0)
        user32.keybd_event(0x1B, 0, 2, 0)
        return {'ok': False, 'reason': 'no-close-item'}
    click_rect(c.BoundingRectangle)
    s = wait_state(w, 'welcome', 5.0)
    return {'ok': s['state'] == 'welcome', 'how': 'closed', 'state': s['state']}


def open_project(w, hwnd, name):
    s = state_of(w)
    if s['state'] == 'editor' and s['project'] == name:
        return {'ok': True, 'how': 'already'}
    if s['state'] == 'editor':
        r = close_project(w, hwnd)
        if not r.get('ok'):
            return {'ok': False, 'reason': 'close-failed:' + str(r.get('reason'))}
    s = wait_state(w, 'welcome', 5.0)
    if s['state'] != 'welcome':
        return {'ok': False, 'reason': 'not-welcome:' + s['state']}
    try:
        card = w.ButtonControl(Name=name, searchDepth=3, searchWaitTime=2.5)
    except Exception:
        time.sleep(1.0)
        try:
            card = w.ButtonControl(Name=name, searchDepth=3, searchWaitTime=2.5)
        except Exception:
            return {'ok': False, 'reason': 'no-card'}
    card.GetLegacyIAccessiblePattern().DoDefaultAction()
    s = wait_state(w, 'editor', 8.0)
    if s['state'] == 'editor':
        return {'ok': True, 'how': 'native', 'project': s['project']}
    return {'ok': False, 'reason': 'open-timeout'}


MENU_MARKERS = {'关闭项目': 'file', '在播放头处分割': 'edit', '跳到开头': 'view'}


def menu_open(w):
    # 深度限制单遍扫描：下拉里各菜单独有的条目名出现=该菜单开着。命中即停。
    hit = {}

    def walk(c, d):
        if d > 6 or hit:
            return
        try:
            children = c.GetChildren()
        except Exception:
            return
        for ch in children:
            if hit:
                return
            try:
                nm = ch.Name
            except Exception:
                nm = ''
            if nm in MENU_MARKERS:
                hit['m'] = MENU_MARKERS[nm]
                return
            walk(ch, d + 1)

    walk(w, 0)
    return {'open': hit.get('m')}


def export_sheet(w):
    # 导出 sheet（Ctrl+E 官方快捷键）特征条目；标题条上的「导出」按钮点击不可靠（Slint 吞非活动窗第一击），键盘通道稳定。
    try:
        c = w.TextControl(Name='目标位置', searchDepth=9, searchWaitTime=0.5)
        # sheet 关闭时 Slint 仍保留隐藏的深层节点，必须看 IsOffscreen
        return not c.IsOffscreen
    except Exception:
        return False


def do_export(w, hwnd):
    # 不依赖 state_of（浮层会改 top-level 名称集）：只有明确是欢迎页才拒绝。
    if state_of(w)['state'] == 'welcome':
        return {'ok': False, 'reason': 'not-editor'}
    was_open = export_sheet(w)
    raise_engine(hwnd)
    log('raise fg=', user32.GetForegroundWindow() == int(hwnd), 'admin=', ADMIN)
    user32.keybd_event(0x11, 0, 0, 0)  # Ctrl down
    user32.keybd_event(0x45, 0, 0, 0)  # E down
    time.sleep(0.05)
    user32.keybd_event(0x45, 0, 2, 0)
    user32.keybd_event(0x11, 0, 2, 0)
    # sheet 打开有动画/布局耗时，轮询等待而不是固定 0.7s 看一眼
    for _ in range(10):
        time.sleep(0.25)
        if export_sheet(w) != was_open:
            break
    log('export done was_open=', was_open, 'now=', export_sheet(w),
        'children=', child_texts(w, 12))
    if was_open:
        if export_sheet(w):
            user32.keybd_event(0x1B, 0, 0, 0)
            time.sleep(0.15)
            user32.keybd_event(0x1B, 0, 2, 0)
            time.sleep(0.5)
        return {'ok': not export_sheet(w), 'closed': True}
    return {'ok': export_sheet(w), 'opened': True}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception:
            continue
        rid = req.get('id')
        op = req.get('op')
        try:
            w, hwnd = find_engine(req.get('hwnd'))
            if w is None and op not in ('ping',):
                resp = {'id': rid, 'error': 'engine window not found'}
            elif op == 'ping':
                resp = {'id': rid, 'result': 'pong'}
            elif op == 'state':
                resp = {'id': rid, 'result': state_of(w)}
            elif op == 'open':
                resp = {'id': rid, 'result': open_project(w, hwnd, req.get('name', ''))}
            elif op == 'clickname':
                label = req.get('label') or ''
                try:
                    c = w.TextControl(Name=label, searchDepth=8, searchWaitTime=1.0)
                    okc = not c.IsOffscreen
                    if okc:
                        click_rect(c.BoundingRectangle)
                        time.sleep(0.35)
                    resp = {'id': rid, 'result': {'ok': bool(okc)}}
                except Exception:
                    resp = {'id': rid, 'result': {'ok': False, 'reason': 'not-found'}}
            elif op == 'sheet':
                resp = {'id': rid, 'result': {'open': export_sheet(w)}}
            elif op == 'export':
                resp = {'id': rid, 'result': do_export(w, hwnd)}
            elif op == 'menu':
                resp = {'id': rid, 'result': menu_open(w)}
            elif op == 'close':
                resp = {'id': rid, 'result': close_project(w, hwnd)}
            else:
                resp = {'id': rid, 'error': 'unknown op ' + str(op)}
        except Exception as e:
            resp = {'id': rid, 'error': f'{type(e).__name__}: {e}'}
        sys.stdout.write(json.dumps(resp, ensure_ascii=False) + '\n')
        sys.stdout.flush()


if __name__ == '__main__':
    main()
