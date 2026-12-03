/**
 * bridge/lifecycle.ts — 手机版生命周期兜底（PM 2026-12-03，M3）。
 *
 * 两个兜底，都是"命令层已强制落盘"之外的第二道保险：
 * 1. 页面隐藏/卸载（切后台、锁屏、进程回收前）：flushNow() 强制落盘。
 *    正常写命令已在返回前 await flushNow，此处兜底引擎内部间接写/竞态残留。
 * 2. Android 返回键（Tauri 2 onBackButtonPress）：有历史就 history.back() 逐页退，
 *    无历史则先落盘再 exit(0)。不注册则 Tauri 默认行为可能在首页直接退出而
 *    不给我们_flush_机会（虽然命令层已落盘，双保险仍要保）。
 *
 * 测试口径（tests/lifecycle_sim.ts）：注入 doc/win/back/exit/flush 四个依赖，
 * 纯逻辑不碰真实 Tauri，可在 Node 下重放 all 分支。
 */

export interface LifecycleDeps {
  /** 强制落盘（env.flushNow）。 */
  flush: () => Promise<void>;
  /**
   * 注册 Android 返回键监听；返回值需提供 remove()（Tauri PluginListener 形状）
   * 或本身是可调用注销函数。非 Android 平台实现为 no-op。
   */
  onBack: (handler: (payload: { canGoBack: boolean }) => void) => Promise<unknown>;
  /** 退出应用（app.exit）。 */
  exit: (code: number) => Promise<void>;
  /** 视图层回退一页（router.back 或 history.back）。 */
  goBack: () => void;
  /** 是否处于路由首页（首页再退=退出）。默认看 location.hash。 */
  isHome?: () => boolean;
  /** 文档/窗口事件源；缺省 globalThis（浏览器）。 */
  doc?: Document;
  win?: Window;
}

/**
 * 安装生命周期监听，返回卸载函数（便于测试清理）。
 * 幂等安装：重复调用时先卸掉上一次。
 */
let uninstall: (() => void) | null = null;

export async function installLifecycle(deps: LifecycleDeps): Promise<() => void> {
  if (uninstall) uninstall();

  const doc = deps.doc ?? (globalThis as { document?: Document }).document;
  const win = deps.win ?? (globalThis as { window?: Window }).window;
  const isHome = deps.isHome ?? (() => {
    const h = (globalThis as { location?: { hash?: string } }).location?.hash ?? "";
    return h === "" || h === "#/" || h === "#";
  });

  const onHide = () => { void deps.flush(); };
  if (doc) {
    doc.addEventListener("visibilitychange", onHide);
    doc.addEventListener("pagehide", onHide);
  }

  let cancelBack: (() => void) | null = null;
  let backListener: { remove?: () => void } | null = null;
  try {
    const registered = await deps.onBack(({ canGoBack }) => {
      if (canGoBack && !isHome()) {
        deps.goBack();
      } else {
        // 首页或无历史：先落盘再退出。命令层的"返回前落盘"是主保证，
        // 这里的 flush 是第二道保险，flush 完成后再退出。
        void deps.flush().finally(() => { void deps.exit(0); });
      }
    });
    if (typeof registered === "function") cancelBack = registered as () => void;
    else if (registered && typeof (registered as { remove?: unknown }).remove === "function") {
      backListener = registered as { remove: () => void };
    }
  } catch {
    /* 非 Android / 浏览器预览：无返回键 API，静默降级 */
  }

  uninstall = () => {
    if (doc) {
      doc.removeEventListener("visibilitychange", onHide);
      doc.removeEventListener("pagehide", onHide);
    }
    if (cancelBack) cancelBack();
    if (backListener) backListener.remove();
    uninstall = null;
  };
  return uninstall;
}
