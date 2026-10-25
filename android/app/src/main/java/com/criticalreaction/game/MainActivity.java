package com.criticalreaction.game;

import android.os.Build;
import android.os.Bundle;
import android.view.Display;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

  @Override
  public void onCreate(Bundle savedInstanceState) {
    // 必须在 super.onCreate 之前注册：Bridge 在 super 里收集插件表，晚注册不会进 JS 全局桥
    registerPlugin(NativeHapticsPlugin.class);
    super.onCreate(savedInstanceState);
    applyImmersiveMode();
    applyWebViewPerfTweaks();
    // preferHighRefreshRate() 实验结论（2026-10-25 真机 A/B）：强制声明
    // preferredDisplayModeId 反而让合成器调度变差（实战 over16.7ms 帧从 ~1%
    // 涨到 ~21%），面板本来就在 120 模式（dumpsys display 实证）。不启用。
  }

  /**
   * WebView 性能向原生设置（2026-10-25 用户指令：安卓原生桥优化）。
   *
   * 1. setRendererPriorityPolicy(IMPORTANT, true)：渲染进程保持「重要」
   *    优先级且不被空闲降级——WebView 在页面静止/切后台后被系统降级，
   *    是实测 rAF 供给劣化的候选原因之一（报告-19 供给双态）。
   * 2. setSafeBrowsingEnabled(false)：跳过 Safe Browsing 的 URL 检查
   *    （本作全部资源本地打包，无外部导航；省一点每请求开销）。
   */
  private void applyWebViewPerfTweaks() {
    try {
      android.webkit.WebView webView = this.bridge != null ? this.bridge.getWebView() : null;
      if (webView == null) return;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        webView.setRendererPriorityPolicy(
            android.webkit.WebView.RENDERER_PRIORITY_IMPORTANT, true);
      }
      android.webkit.WebSettings settings = webView.getSettings();
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        settings.setSafeBrowsingEnabled(false);
      }
    } catch (Exception ignored) {
      // 个别 ROM 行为差异：拿不到 WebView 就跳过，不影响启动
    }
  }

  /**
   * 声明窗口偏好刷新率 = 面板最高（本机 120Hz）。
   *
   * 不声明时系统按内容给窗口投票，合成器在 60/120 之间漂移——实测 WebView 的
   * rAF 间隔呈 8.3/12/16.7ms 混合分布（空页面也是如此），任何 JS 层的帧率
   * 钉子（FramePacer 的确定性分频）都锁不出稳定步进。声明 preferredDisplayModeId
   * 后窗口锁定 120，rAF/合成器随之规整。JS 层的 60fps 钉子由分频实现，
   * 与这里不冲突：被分频跳过的拍不提交，合成器呈现上一帧。
   */
  private void preferHighRefreshRate() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
    try {
      Display display = getWindowManager().getDefaultDisplay();
      Display.Mode[] modes = display.getSupportedModes();
      Display.Mode best = null;
      // 选当前分辨率下刷新率最高的模式（各设备自动取其最高，不写死 120）
      for (Display.Mode mode : modes) {
        if (mode.getPhysicalWidth() != display.getMode().getPhysicalWidth()
            || mode.getPhysicalHeight() != display.getMode().getPhysicalHeight()) continue;
        if (best == null || mode.getRefreshRate() > best.getRefreshRate()) best = mode;
      }
      if (best != null) {
        Window window = getWindow();
        WindowManager.LayoutParams attrs = window.getAttributes();
        attrs.preferredDisplayModeId = best.getModeId();
        window.setAttributes(attrs);
      }
    } catch (Exception ignored) {
      // 个别 ROM 的模式表行为怪异：拿不到就维持系统默认
    }
  }

  @Override
  public void onWindowFocusChanged(boolean hasFocus) {
    super.onWindowFocusChanged(hasFocus);
    // 对话框/切换应用回来后系统栏会重新出现，拿到焦点即重新进入沉浸式
    if (hasFocus) applyImmersiveMode();
  }

  /** 沉浸式全屏：隐藏状态栏/导航栏（下滑临时呼出），画面延伸进刘海与系统栏区域。 */
  private void applyImmersiveMode() {
    // NO_LIMITS 强制窗口内容铺满整个屏幕（不留给状态栏/手势条任何 inset）——
    // 部分国产 ROM（MIUI）会忽略 setDecorFitsSystemWindows(false)，必须用窗口标志硬保证
    getWindow().addFlags(
        WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
            | WindowManager.LayoutParams.FLAG_FULLSCREEN);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      getWindow().getAttributes().layoutInDisplayCutoutMode =
          WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      getWindow().setDecorFitsSystemWindows(false);
      android.view.WindowInsetsController controller = getWindow().getInsetsController();
      if (controller != null) {
        controller.hide(android.view.WindowInsets.Type.statusBars() | android.view.WindowInsets.Type.navigationBars());
        controller.setSystemBarsBehavior(
            android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
      }
    } else {
      getWindow().getDecorView().setSystemUiVisibility(
          View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
              | View.SYSTEM_UI_FLAG_FULLSCREEN
              | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
              | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
              | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
              | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }
  }
}
