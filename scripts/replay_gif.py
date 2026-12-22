"""Render a compact, offline GIF from dashboard samples. Requires Pillow >= 10."""
import json
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

BG = "#101317"
PANEL = "#191d23"
LINE = "#333941"
FG = "#f3f5f7"
MUTED = "#adb6c1"
ACCENT = "#ff833d"
OK = "#67d6ac"
BAD = "#ff787d"


@lru_cache(None)
def font(size, bold=False, mono=False):
    linux = "DejaVuSansMono" if mono else "DejaVuSans"
    windows = "consola" if mono else "segoeui"
    for name in [linux + ("-Bold" if bold else ""), windows + ("b" if bold else "")]:
        try:
            return ImageFont.truetype(name + ".ttf", size)
        except OSError:
            pass
    raise RuntimeError("Install DejaVu Sans and DejaVu Sans Mono")


def render(frame, first, index, count):
    image = Image.new("RGB", (1000, 430), BG)
    canvas = ImageDraw.Draw(image)

    def label(x, y, text, color=FG, size=18, bold=False, mono=False, anchor="lm"):
        canvas.text((x, y), text, fill=color, font=font(size, bold, mono), anchor=anchor)

    nodes = {n["id"]: n["status"]["groups"][0] for n in frame["nodes"]}
    leader = next((i for i, n in nodes.items() if n["role"] == "leader"), None)
    status = "NO QUORUM" if len(nodes) < 2 else "ELECTING" if not leader else "MAJORITY ONLINE"
    tone = BAD if len(nodes) < 2 else ACCENT if not leader else OK
    label(36, 37, "RivetKV", ACCENT, 25, True)
    label(179, 38, "FAILURE LAB   /   RECORDED RUN", MUTED, 16, mono=True)
    label(962, 38, f"+{(frame['at'] - first)/1000:.2f} s", FG, 19, mono=True, anchor="rm")
    canvas.line((36, 72, 964, 72), LINE)
    label(36, 118, frame["title"], FG, 32, True)
    label(962, 118, status, tone, 18, True, True, "rm")
    for node in range(1, 4):
        x = 36 + (node-1)*315
        state = nodes.get(node)
        color = BAD if not state else ACCENT if node == leader else OK
        canvas.rounded_rectangle((x, 164, x+298, 325), radius=10, fill=PANEL, outline=LINE, width=2)
        canvas.ellipse((x+20, 191, x+32, 203), color)
        label(x+46, 196, f"Node {node}", FG, 22, True)
        label(x+20, 242, state["role"].upper() if state else "STOPPED", color, 21, True, True)
        info = f"term {state['term']}   commit {state['commit']}" if state else "no local report"
        label(x+20, 290, info, MUTED, 17, mono=True)
    label(36, 365, f"{len(nodes)} of 3 voters reporting   /   2 required for quorum", MUTED, 18)
    label(962, 365, f"{index+1:02} / {count:02}", FG, 17, mono=True, anchor="rm")
    for i in range(count):
        x = 36 + i*928/count
        canvas.rectangle((x, 397, x+928/count-5, 401), ACCENT if i <= index else LINE)
    return image


if __name__ == "__main__":
    data = json.loads(Path("dashboard/public/replay.json").read_text())
    frames = [f for f in data["frames"] if f["title"]]
    images = [render(f, frames[0]["at"], i, len(frames)) for i, f in enumerate(frames)]
    out = Path("docs/media/failover.gif")
    out.parent.mkdir(exist_ok=True)
    images[0].save(out, save_all=True, append_images=images[1:], loop=0,
                   duration=[1650] * (len(images)-1) + [2600], disposal=2)
    with Image.open(out) as gif:
        assert gif.n_frames == len(frames)
        for i in range(gif.n_frames):
            gif.seek(i)
            gif.load()
    print(out, len(frames), "milestones")
