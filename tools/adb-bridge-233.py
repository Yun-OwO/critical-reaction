#!/usr/bin/env python3
"""把测试机 192.168.50.233:5555 的 adb 端口镜像到本机 127.0.0.1:5555。

用途：配一个开机自启的 systemd --user 服务，之后任何工具都能直接
`adb connect localhost:5555`，不必记手机 IP（IP 会在 DHCP 池里漂移）。

原理：一个最小 TCP 中继。`adb connect 127.0.0.1:5555` 时 adb server 只是
按 adb 协议直连这个 TCP 端口，因此纯字节转发即可，不需要 adb 自身的 forward。
（实测 `adb forward tcp:5555 tcp:5555` 那条路走不通：手机端 adbd 的 5555 是
「无线调试」自己的监听口，不是可被 forward 的目标。）

环境变量：
  PHONE_HOST / PHONE_PORT  手机地址，默认 192.168.50.233:5555
  LISTEN_HOST / LISTEN_PORT 监听地址，默认 127.0.0.1:5555
    （systemd 单元里显式设为 0.0.0.0:5555，以便通过内网穿透从外网接入）

关于「allow-origin」：本中继是**裸 TCP 字节转发**，不解析 HTTP/WebSocket，
因此没有 Origin / CORS 这类概念，也就不需要放行某个 origin——所有来源地址
一律接受（这就是 0.0.0.0 + 不做来源校验的效果）。若对端工具（如 adb over
WebSocket 的网页版客户端）会发 HTTP 握手并要求 `Access-Control-Allow-Origin`，
那需要在它自己的 HTTP/WS 层上解决，本脚本不涉及。

安全提示：0.0.0.0 意味着同一内网（以及任何能到达该端口的人）都能控制这台
测试机（adb 权限等于设备 root 级调试）。仅在可信网络使用，用完可
`systemctl --user stop adb-bridge-233`。
"""
from __future__ import annotations

import os
import select
import socket
import sys
import threading
import time

PHONE_HOST = os.environ.get("PHONE_HOST", "192.168.50.233")
PHONE_PORT = int(os.environ.get("PHONE_PORT", "5555"))
LISTEN_HOST = os.environ.get("LISTEN_HOST", "127.0.0.1")
LISTEN_PORT = int(os.environ.get("LISTEN_PORT", "5555"))
CONNECT_TIMEOUT = 5.0
BUF = 65536


def log(msg: str) -> None:
    print(f"[{time.strftime('%F %T')}] {msg}", flush=True)


def pump(src: socket.socket, dst: socket.socket) -> None:
    try:
        while True:
            data = src.recv(BUF)
            if not data:
                break
            dst.sendall(data)
    except OSError:
        pass
    finally:
        for s in (src, dst):
            try:
                s.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


def handle(client: socket.socket) -> None:
    upstream = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    upstream.settimeout(CONNECT_TIMEOUT)
    try:
        upstream.connect((PHONE_HOST, PHONE_PORT))
    except OSError as exc:
        log(f"upstream connect failed ({PHONE_HOST}:{PHONE_PORT}): {exc}")
        client.close()
        upstream.close()
        return
    upstream.settimeout(None)
    client.settimeout(None)
    t = threading.Thread(target=pump, args=(client, upstream), daemon=True)
    t.start()
    pump(upstream, client)
    t.join(timeout=1.0)


def main() -> int:
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        srv.bind((LISTEN_HOST, LISTEN_PORT))
    except OSError as exc:
        log(f"bind {LISTEN_HOST}:{LISTEN_PORT} failed: {exc}")
        return 1
    srv.listen(16)
    log(f"relay listening on {LISTEN_HOST}:{LISTEN_PORT} -> {PHONE_HOST}:{PHONE_PORT}")
    while True:
        try:
            client, _ = srv.accept()
        except OSError as exc:
            log(f"accept failed: {exc}")
            time.sleep(1)
            continue
        threading.Thread(target=handle, args=(client,), daemon=True).start()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(0)
