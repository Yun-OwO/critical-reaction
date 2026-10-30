#!/usr/bin/env bash
# 实机验证：构建 → 同步 Capacitor → 安装 → 启动 → 采集日志与截图
#
# 为什么需要它：本机 headless chromium 只能用 SwiftShader 软件渲染，
# 帧率完全没有参考价值（1080×2400 下只有个位数），更测不出真实的
# 填充率与 GPU 行为。真机是唯一可信的性能观测点。
#
# 用法：bash tools/device-verify.sh [--install]
set -uo pipefail

export PATH=/opt/android-sdk/platform-tools:/opt/jdk/bin:$PATH
export JAVA_HOME=/opt/jdk
export ANDROID_HOME=/opt/android-sdk

# 两台测试机：Adreno 650（22021211RC）与天玑 9400（OnePlus PLC110）。
# 天玑机地址会随 DHCP 漂移，连不上时先用 `adb connect <ip>:5555` 重新连。
DEVICE="${DEVICE:-192.168.50.233:5555}"
PKG="com.criticalreaction.game"
# activity 全名必须以包名开头：`.MainActivity` 是相对包名的简写。
# 旧值 com.critical.reaction.MainActivity 是错的（会把 am start 打空）。
ACT="$PKG/.MainActivity"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SHOTS="$ROOT/docs/验证截图"
mkdir -p "$SHOTS"

step() { printf '\n=== %s ===\n' "$1"; }

step "0. 设备信息"
adb -s "$DEVICE" shell getprop ro.product.model
adb -s "$DEVICE" shell getprop ro.build.version.release
adb -s "$DEVICE" shell wm size
adb -s "$DEVICE" shell wm density
# 真实 GPU —— 这是本机 headless 拿不到的关键信息
adb -s "$DEVICE" shell dumpsys SurfaceFlinger 2>/dev/null | grep -iE "GLES:|OpenGL" | head -2

if [ "${1:-}" = "--install" ]; then
  step "1. 构建前端"
  cd "$ROOT" && npm run build >/tmp/opencode/dev-build.log 2>&1 || { echo "构建失败"; tail -20 /tmp/opencode/dev-build.log; exit 1; }
  echo "前端构建 OK"

  step "2. 同步到 Android"
  npx cap sync android >/tmp/opencode/dev-sync.log 2>&1 || { echo "同步失败"; tail -20 /tmp/opencode/dev-sync.log; exit 1; }
  echo "同步 OK"

  step "3. 打包 APK"
  (cd "$ROOT/android" && ./gradlew assembleDebug --no-daemon -q) >/tmp/opencode/dev-apk.log 2>&1 \
    || { echo "打包失败"; tail -30 /tmp/opencode/dev-apk.log; exit 1; }
  APK="$ROOT/android/app/build/outputs/apk/debug/app-debug.apk"
  echo "APK: $APK ($(du -h "$APK" | cut -f1))"

  step "4. 安装"
  adb -s "$DEVICE" install -r "$APK" 2>&1 | tail -2
fi

step "5. 清日志并启动"
adb -s "$DEVICE" logcat -c 2>/dev/null
adb -s "$DEVICE" shell am force-stop "$PKG"
adb -s "$DEVICE" shell am start -n "$ACT" >/dev/null 2>&1
sleep 6

step "6. JS 控制台 / 错误日志"
adb -s "$DEVICE" logcat -d 2>/dev/null \
  | grep -iE "chromium|Capacitor|Console|criticalreaction|AndroidRuntime|FATAL" \
  | grep -viE "^$" | tail -40

step "7. 截图"
TS=$(date +%H%M%S)
adb -s "$DEVICE" exec-out screencap -p > "$SHOTS/device-$TS.png" 2>/dev/null
echo "已保存 docs/验证截图/device-$TS.png ($(du -h "$SHOTS/device-$TS.png" | cut -f1))"

echo
echo "提示：进入战斗后再次运行第 6/7 步，可对比战斗中的报错与帧率。"