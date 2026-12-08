import sys
from collections import deque

import numpy as np
from PIL import Image


def near_of(m):
    """返回与 m 为 True 的点四邻接触的像素。"""
    n = np.zeros_like(m)
    n[1:, :] |= m[:-1, :]
    n[:-1, :] |= m[1:, :]
    n[:, 1:] |= m[:, :-1]
    n[:, :-1] |= m[:, 1:]
    return n


def main(path_in, path_out):
    src = Image.open(path_in).convert("RGB")
    src = src.crop((4, 6, src.width - 4, src.height - 12))  # 去掉三视图的虚线标记
    a = np.array(src).astype(np.int16)
    H, W, _ = a.shape
    bg = np.median(
        np.concatenate([a[0:3, :, :].reshape(-1, 3), a[-3:, :, :].reshape(-1, 3),
                        a[:, 0:3, :].reshape(-1, 3), a[:, -3:, :].reshape(-1, 3)]), axis=0)
    dist = np.sqrt(((a - bg) ** 2).sum(axis=2))
    thr = 34

    # background=True 表示背景
    background = np.zeros((H, W), bool)
    dq = deque()
    for x, y in [(0, 0), (W - 1, 0), (0, H - 1), (W - 1, H - 1)]:
        if background[y, x] or dist[y, x] >= thr:
            continue
        background[y, x] = True
        dq.append((x, y))
    while dq:
        x, y = dq.popleft()
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if 0 <= nx < W and 0 <= ny < H and not background[ny, nx] and dist[ny, nx] < thr:
                background[ny, nx] = True
                dq.append((nx, ny))

    # 小块（虚线残段、碎点）删掉：这些块原来是背景，现在改回前景也无妨，干脆保留为透明
    lab = np.zeros((H, W), np.int32)
    cur = 0
    for y in range(H):
        for x in range(W):
            if background[y, x] and lab[y, x] == 0:
                cur += 1
                dq = deque([(x, y)])
                lab[y, x] = cur
                size = 0
                while dq:
                    cx, cy = dq.popleft()
                    size += 1
                    for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                        if 0 <= nx < W and 0 <= ny < H and background[ny, nx] and lab[ny, nx] == 0:
                            lab[ny, nx] = cur
                            dq.append((nx, ny))
                if size < 400:
                    background[lab == cur] = False  # 小块当黑点：保持透明不了，干脆并入前景再被删
    # 上面把小块并进了前景，这里再把它们明确去掉
    fig = ~background

    # 边缘去溢色
    for _ in range(4):
        mn = a.min(axis=2)
        mx = a.max(axis=2)
        spill = fig & near_of(~fig) & ((dist < 66) | ((mn > 196) & ((mx - mn) < 24)))
        fig &= ~spill

    # 往里收 1px，去掉残边
    fig_tmp = fig.copy()
    fig = fig_tmp.copy()
    fig[1:, :] &= fig_tmp[:-1, :]
    fig[:-1, :] &= fig_tmp[1:, :]
    fig[:, 1:] &= fig_tmp[:, :-1]
    fig[:, :-1] &= fig_tmp[:, 1:]

    # 原图自带的白色描边：贴透明且够亮的，压成冷蓝灰（贴近夜色，不会像贴纸）
    rgb = a.astype(np.int16).copy()
    for _ in range(3):
        rim = fig & near_of(~fig) & (rgb.max(axis=2) > 168)
        target = np.array([88, 112, 148], np.int16)
        rgb[rim] = (rgb[rim] * 0.30 + target * 0.70).astype(np.int16)

    rgb = np.clip(rgb, 0, 255).astype(np.uint8)
    alpha = np.where(fig, 255, 0).astype(np.uint8)
    out = np.dstack([rgb, alpha])
    Image.fromarray(out, "RGBA").save(path_out)
    print(path_out, W, H, "opaque", int(fig.sum()), "bg", [int(v) for v in bg])


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
