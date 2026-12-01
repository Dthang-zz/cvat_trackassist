"""Timeline HTML tĩnh (một file, không cần mạng) cho người sửa bản nháp.

Mỗi track là một hàng: đoạn nhìn thấy, đoạn occluded (sọc), keyframe (vạch),
và các chỗ nghi ngờ (khung màu theo mức độ). Bấm một dòng trong bảng để tô
sáng track và frame tương ứng. Số frame theo CVAT (đếm từ 0).
"""

from __future__ import annotations

import html
from pathlib import Path

from ..schema import Clip, dense_boxes, segments
from .rules import Issue

LABEL_COLORS = {
    "pedestrian": "#d9485f",
    "rider": "#e8871e",
    "car": "#1f9e89",
    "truck": "#3b6fd4",
    "bus": "#7b4fd0",
    "motorcycle": "#b8901a",
    "bicycle": "#2f9e44",
}
SEV_COLORS = {"cao": "var(--sev-high)", "vua": "var(--sev-mid)", "thap": "var(--sev-low)"}
SEV_NAMES = {"cao": "Cao", "vua": "Vừa", "thap": "Thấp"}

CELL, ROW, LEFT, TOP = 14, 26, 150, 28

CSS = """
:root{--bg:#fbfaf7;--fg:#1d1d1b;--muted:#6b6a64;--line:#e4e2da;--card:#ffffff;
--sev-high:#c92a2a;--sev-mid:#d9780f;--sev-low:#7a7a72;--hl:rgba(255,212,59,.35)}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#16161a;--fg:#ecebe6;--muted:#a3a29b;
--line:#2c2c33;--card:#1e1e24;--sev-high:#ff6b6b;--sev-mid:#ffa94d;--sev-low:#9a9a92;--hl:rgba(255,212,59,.18)}}
:root[data-theme="dark"]{--bg:#16161a;--fg:#ecebe6;--muted:#a3a29b;--line:#2c2c33;--card:#1e1e24;
--sev-high:#ff6b6b;--sev-mid:#ffa94d;--sev-low:#9a9a92;--hl:rgba(255,212,59,.18)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);
font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:1200px;margin:0 auto;padding:24px 16px 48px}
h1{font-size:20px;margin:0 0 4px}p.sub{color:var(--muted);margin:0 0 16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px;margin-bottom:16px}
.scroll{overflow-x:auto}svg text{fill:var(--fg);font-size:11px}svg .muted{fill:var(--muted)}
.legend{display:flex;flex-wrap:wrap;gap:12px;color:var(--muted);font-size:12px;margin-bottom:8px}
.legend span{display:inline-flex;align-items:center;gap:6px}.sw{width:14px;height:10px;border-radius:2px;display:inline-block}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--muted);font-weight:600}tr.issue{cursor:pointer}tr.issue:hover,tr.active{background:var(--hl)}
.sev{font-weight:600}.row-hl{fill:var(--hl)}
"""

JS = """
document.querySelectorAll('tr.issue').forEach(function(tr){tr.addEventListener('click',function(){
document.querySelectorAll('tr.active').forEach(function(x){x.classList.remove('active')});tr.classList.add('active');
var r=document.getElementById('hl');var row=+tr.dataset.row,a=+tr.dataset.a,b=+tr.dataset.b;
r.setAttribute('x',LEFT+a*CELL);r.setAttribute('width',(b-a+1)*CELL);r.setAttribute('y',TOP+row*ROW);
r.setAttribute('height',ROW);r.style.display='';document.querySelector('.scroll').scrollLeft=Math.max(0,LEFT+a*CELL-200);});});
"""


def render_timeline(clip: Clip, issues: list[Issue], title: str | None = None) -> str:
    n = clip.frames
    tracks = sorted(clip.tracks, key=lambda t: t.id)
    row_of = {t.id: i for i, t in enumerate(tracks)}
    width = LEFT + n * CELL + 10
    height = TOP + len(tracks) * ROW + 10
    e = html.escape
    parts = [
        f'<svg width="{width}" height="{height}" viewBox="0 0 {width} {height}" role="img" aria-label="Timeline các track">',
        '<defs><pattern id="hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
        '<rect width="5" height="5" fill="white" fill-opacity=".0"/><line x1="0" y1="0" x2="0" y2="5" stroke="white" stroke-width="2" stroke-opacity=".55"/></pattern></defs>',
    ]
    for f in range(0, n, 5):
        x = LEFT + f * CELL
        parts.append(f'<line x1="{x}" y1="{TOP - 4}" x2="{x}" y2="{height - 10}" stroke="var(--line)"/>')
        parts.append(f'<text x="{x + 2}" y="{TOP - 10}" class="muted">{f}</text>')
    parts.append(f'<rect id="hl" class="row-hl" x="0" y="0" width="0" height="0" style="display:none"/>')
    for t in tracks:
        y = TOP + row_of[t.id] * ROW
        color = LABEL_COLORS.get(t.label, "#888")
        parts.append(f'<text x="8" y="{y + 17}">#{t.id} {e(t.label)}</text>')
        d = dense_boxes(t, n)
        for s, end in segments(d):
            parts.append(
                f'<rect x="{LEFT + s * CELL}" y="{y + 5}" width="{(end - s + 1) * CELL}" height="{ROW - 10}" rx="3" fill="{color}"/>'
            )
            for os_, oe in segments(f for f in range(s, end + 1) if d[f].occluded):
                parts.append(
                    f'<rect x="{LEFT + os_ * CELL}" y="{y + 5}" width="{(oe - os_ + 1) * CELL}" height="{ROW - 10}" fill="url(#hatch)"/>'
                )
        for b in t.boxes:
            if b.keyframe and not b.outside:
                x = LEFT + b.f * CELL + CELL / 2
                parts.append(f'<line x1="{x}" y1="{y + 3}" x2="{x}" y2="{y + ROW - 3}" stroke="var(--fg)" stroke-width="2"/>')
    for it in issues:
        if it.track_id not in row_of:
            continue
        y = TOP + row_of[it.track_id] * ROW
        parts.append(
            f'<rect x="{LEFT + it.frame_start * CELL + 1}" y="{y + 2}" width="{(it.frame_end - it.frame_start + 1) * CELL - 2}" '
            f'height="{ROW - 4}" rx="4" fill="none" stroke="{SEV_COLORS.get(it.severity, "red")}" stroke-width="2">'
            f"<title>{e(it.rule)}: {e(it.message)}</title></rect>"
        )
    parts.append("</svg>")

    rows = []
    for it in issues:
        frames = f"{it.frame_start}" if it.frame_start == it.frame_end else f"{it.frame_start}–{it.frame_end}"
        rows.append(
            f'<tr class="issue" data-row="{row_of.get(it.track_id, 0)}" data-a="{it.frame_start}" data-b="{it.frame_end}">'
            f'<td class="sev" style="color:{SEV_COLORS.get(it.severity)}">{SEV_NAMES.get(it.severity, it.severity)}</td>'
            f"<td>#{it.track_id} {e(it.label)}</td><td>{frames}</td><td>{e(it.rule)}</td><td>{e(it.message)}</td></tr>"
        )
    n_kf = sum(1 for t in tracks for b in t.boxes if b.keyframe and not b.outside)
    legend = "".join(
        f'<span><i class="sw" style="background:{c}"></i>{k}</span>' for k, c in LABEL_COLORS.items()
    )
    title = title or f"Timeline {clip.clip_id}"
    js = JS.replace("LEFT", str(LEFT)).replace("CELL", str(CELL)).replace("TOP", str(TOP)).replace("ROW", str(ROW))
    return f"""<!doctype html><html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{e(title)}</title><style>{CSS}</style></head>
<body><main><h1>{e(title)}</h1>
<p class="sub">{len(tracks)} track · {n_kf} keyframe · {n} frame (đánh số theo CVAT, từ 0) · {len(issues)} chỗ cần xem</p>
<div class="card"><div class="legend">{legend}<span><i class="sw" style="background:#888;background-image:repeating-linear-gradient(45deg,transparent 0 3px,rgba(255,255,255,.6) 3px 5px)"></i>occluded</span>
<span>│ keyframe</span><span><i class="sw" style="border:2px solid var(--sev-high)"></i>chỗ nghi ngờ</span></div>
<div class="scroll">{''.join(parts)}</div></div>
<div class="card scroll"><table><thead><tr><th>Mức</th><th>Track</th><th>Frame</th><th>Luật</th><th>Nội dung</th></tr></thead>
<tbody>{''.join(rows) or '<tr><td colspan="5">Không có cảnh báo.</td></tr>'}</tbody></table></div>
</main><script>{js}</script></body></html>
"""


def write_timeline(clip: Clip, issues: list[Issue], path: str | Path, title: str | None = None) -> Path:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(render_timeline(clip, issues, title), encoding="utf-8")
    return path
