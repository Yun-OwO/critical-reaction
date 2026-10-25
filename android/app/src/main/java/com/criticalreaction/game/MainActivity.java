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
    // preferHighRefreshRate() 实验结论（2026-10-25 真机 A/B）：强制声明
    // preferredDisplayModeId 反而让合成器调度变差（实战 over16.7ms 帧从 ~1%
    // 涨到 ~21%），面板本来就在 120 模式（dumpsys display 实证）。不启用。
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
