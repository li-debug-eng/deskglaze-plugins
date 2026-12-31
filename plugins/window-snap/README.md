# 窗口分屏 / Window Snap

适用于 DeskGlaze 0.2.9 及以上版本（API 11）。全部操作使用宿主原生接口，离线运行，无需外部进程。

## 使用方法

- 单击顶栏图标打开面板。默认跟随最近的前台窗口。点击面板顶部的窗口信息可刷新，点击下方「选择其他窗口」中的一项会激活并固定目标。要恢复自动选择，点「取消选定，跟随前台窗口」。列表最多显示 12 个其他窗口。
- 可选左右或上下半屏、四角、居中、最大化与还原、最小化。开启「带鱼屏三等分预设」还可选择左、中、右三分之一或左、右三分之二。
- 连接多块屏幕时，点上一块、下一块或指定屏幕。插件按窗口中心确定原屏幕，在目标可用区域内按比例保留位置和大小。可设置自动避让顶栏与 Dock、0 / 8 / 16 像素间距（随屏幕缩放）、65% / 75% / 85% 居中比例和高亮动画。
- 右击顶栏图标可快速分屏、跨屏、撤销或恢复最近保存的四套布局。顶栏可只显示图标、附带应用名或隐藏。控制中心方块可快速居中，再点可还原有位置记录的窗口。
- 「撤销上次分屏」按窗口保留一次移动前的位置，最多记忆 20 个窗口，重载后清空。

## 工作区布局

在布局名称框输入名称并按回车保存，留空或点「自动命名并保存」会生成「布局 N」。点击布局名称恢复，点击对应的删除按钮移除。最多保存 6 套，每套最多 24 个可见窗口，合计上限 64 KiB。存满后请先删除不需要的布局。

恢复时仅匹配正在运行的窗口。同一应用先匹配标题相同的窗口，再按标题相似度逐一配对。原屏幕断开时使用主屏。面板或通知会显示成功数和总数，标题相同或变化较大时可能匹配不准。

API 11 未提供最大化标志，插件根据窗口边界和最近操作判断。尚未收到窗口边界时，插件使用主屏作为起点，跨屏时在目标屏幕居中。此时不能保存布局，也无法记录原位置供撤销。应用自身的尺寸限制可能影响最终结果。

## 快捷键 / Shortcuts

在 DeskGlaze 插件详情页自行绑定快捷键。插件不预占任何组合键。
Assign shortcuts in the plugin details in DeskGlaze. No key combinations are reserved.

| 命令 ID / Command ID | 操作 | Action |
| --- | --- | --- |
| `snap_left` | 左半屏 | Snap Left |
| `snap_right` | 右半屏 | Snap Right |
| `snap_center` | 居中大窗 | Center Window |
| `snap_max` | 最大化 / 还原 | Maximize / Restore |
| `snap_tl` | 左上四分屏 | Top-Left Quarter |
| `snap_tr` | 右上四分屏 | Top-Right Quarter |
| `snap_bl` | 左下四分屏 | Bottom-Left Quarter |
| `snap_br` | 右下四分屏 | Bottom-Right Quarter |
| `move_next` | 移至下一块屏 | Move to Next Screen |
| `undo_snap` | 撤销上次分屏 | Undo Last Snap |

## 权限与隐私 / Permissions and privacy

| 权限 / Permission | 用途 | Purpose |
| --- | --- | --- |
| `manage` | 枚举、激活、移动、最大化、还原与最小化窗口 | List, activate, move, maximize, restore and minimize windows |
| `layout` | 读取屏幕、缩放比例与可见窗口边界 | Read screens, scaling and visible window bounds |
| `window` | 获取最近前台应用和标题 | Track the foreground app and title |
| `layer` | 接收桌面布局事件，显示鼠标可穿透的短暂高亮 | Receive desktop layout events and show a brief click-through highlight |

无需 `run` 或 `net`。面板关闭时不轮询。仅在保存布局时将布局名、应用可执行文件名、标题片段（可能包含文档名）、屏幕标识和相对位置与大小写入本机插件存储。

Window Snap uses native APIs in DeskGlaze 0.2.9 or later (API 11). It runs offline, starts no external process and requests neither `run` nor `net`. There is no polling while the panel is hidden. Saved layouts stay in local plugin storage. They contain layout names, executable names, short title hints that can include document names, screen IDs and relative positions and sizes.

## Using Window Snap

- Click the top bar icon to open the panel. Window Snap follows the foreground window by default. Click the target to refresh, or select one of up to 12 other windows to activate and pin it. Choose **Follow active window** to unpin it.
- Choose halves, quarters, center, maximize, restore or minimize. Enable ultrawide presets for thirds and two-thirds. Set the centered size to 65%, 75% or 85%, select a DPI-scaled gap of 0, 8 or 16 pixels, and optionally avoid the bar and Dock or highlight snaps.
- Move to the previous, next or a specific screen. The window center determines its current screen. Moves preserve the relative position and size within the destination work area. Undo remembers one previous rectangle for each of the last 20 windows until reload.
- Right-click the top bar for common actions and the four newest layouts. The bar can show an icon, include the app name or stay hidden. The Control Center tile centers the window and can return it to its previous position.
- Enter a layout name and press Enter, or save with an automatic name. Click a layout to restore it or use its delete button. The six layouts share 64 KiB, with up to 24 visible windows each. Delete an old layout to free space.
- Restore matches running windows once each by executable and title, preferring exact titles. Similar titles can cause mismatches. A disconnected screen falls back to the primary screen. The result shows how many windows were restored.

API 11 supplies no maximized flag, so Window Snap estimates it from window bounds and recent actions. Before bounds arrive, it assumes the primary screen and centers moves on the destination. Layout capture and undo need known window positions. Apps may enforce their own size limits.
