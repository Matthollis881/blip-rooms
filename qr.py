"""A very small QR code maker (byte mode, error level L, versions 1-5): enough for a short web address."""

SIZES = {1: (19, 7), 2: (34, 10), 3: (55, 15), 4: (80, 20), 5: (108, 26)}   # version: (data bytes, error bytes)


def _mul(a, b):
    r = 0
    for i in range(7, -1, -1):
        r = (r << 1) ^ ((r >> 7) * 0x11D)
        r ^= ((b >> i) & 1) * a
    return r & 0xFF


def _ecc(data, n):
    gen = [0] * (n - 1) + [1]
    root = 1
    for _ in range(n):
        for j in range(n):
            gen[j] = _mul(gen[j], root) ^ (gen[j + 1] if j + 1 < n else 0)
        root = _mul(root, 2)
    rem = [0] * n
    for byte in data:
        factor = byte ^ rem.pop(0)
        rem.append(0)
        rem = [r ^ _mul(g, factor) for r, g in zip(rem, gen)]
    return rem


def matrix(text):
    """Return the QR code as a list of rows of 0/1 (no quiet border)."""
    raw = text.encode("utf-8")
    version = next(v for v, (cap, _) in SIZES.items() if len(raw) + 2 <= cap)
    cap, necc = SIZES[version]
    bits = "0100" + format(len(raw), "08b") + "".join(format(b, "08b") for b in raw)
    bits += "0" * min(4, cap * 8 - len(bits))
    bits += "0" * (-len(bits) % 8)
    data = [int(bits[i:i + 8], 2) for i in range(0, len(bits), 8)]
    data += [0xEC if i % 2 == 0 else 0x11 for i in range(cap - len(data))]
    words = data + _ecc(data, necc)

    size = 17 + 4 * version
    grid = [[0] * size for _ in range(size)]
    fixed = [[False] * size for _ in range(size)]

    def put(x, y, dark):
        if 0 <= x < size and 0 <= y < size:
            grid[y][x] = 1 if dark else 0
            fixed[y][x] = True

    for i in range(size):                                   # timing lines
        put(6, i, i % 2 == 0)
        put(i, 6, i % 2 == 0)
    for cx, cy in ((3, 3), (size - 4, 3), (3, size - 4)):   # the three big corner squares
        for dy in range(-4, 5):
            for dx in range(-4, 5):
                put(cx + dx, cy + dy, max(abs(dx), abs(dy)) not in (2, 4))
    if version > 1:                                         # small alignment square
        for dy in range(-2, 3):
            for dx in range(-2, 3):
                put(size - 7 + dx, size - 7 + dy, max(abs(dx), abs(dy)) != 1)

    mask = 0
    info = (1 << 3) | mask                                  # error level L
    rem = info
    for _ in range(10):
        rem = (rem << 1) ^ ((rem >> 9) * 0x537)
    fmt = ((info << 10) | rem) ^ 0x5412
    bit = lambda i: (fmt >> i) & 1
    for i in range(6):
        put(8, i, bit(i))
    put(8, 7, bit(6))
    put(8, 8, bit(7))
    put(7, 8, bit(8))
    for i in range(9, 15):
        put(14 - i, 8, bit(i))
    for i in range(8):
        put(size - 1 - i, 8, bit(i))
    for i in range(8, 15):
        put(8, size - 15 + i, bit(i))
    put(8, size - 8, 1)

    stream = "".join(format(w, "08b") for w in words)
    k = 0
    right = size - 1
    while right >= 1:
        if right == 6:
            right = 5
        for vert in range(size):
            for j in range(2):
                x = right - j
                y = size - 1 - vert if ((right + 1) & 2) == 0 else vert
                if not fixed[y][x]:
                    value = int(stream[k]) if k < len(stream) else 0
                    k += 1
                    grid[y][x] = value ^ (1 if (x + y) % 2 == 0 else 0)
        right -= 2
    return grid
