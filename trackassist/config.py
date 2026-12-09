"""Đọc config YAML, file .env và ghi run.json cho mỗi lần chạy."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CONFIG = ROOT / "configs" / "default.yaml"


# Clip đo luôn được bảo vệ (không xem GT trước khi xong phiên, không bấm giờ lại, không dùng extension...):
# mọi clip C/K cũ cộng các clip trong bảng phân công của thiết kế hiện hành (paths.phan_cong).
MEASURED_PREFIX = ("C", "K")
_measured_cache: dict[str, tuple[float, frozenset[str]]] = {}


def measured_clips(cfg: dict | None = None) -> frozenset[str]:
    if cfg is None:
        cfg = load_config(None)
    p = Path(cfg["paths"].get("phan_cong", "clips/phan_cong.csv"))
    p = p if p.is_absolute() else ROOT / p
    if not p.is_file():
        return frozenset()
    mtime = p.stat().st_mtime
    hit = _measured_cache.get(str(p))
    if hit and hit[0] == mtime:
        return hit[1]
    import csv

    with p.open(encoding="utf-8-sig", newline="") as fh:
        clips = frozenset(r["clip_id"].strip() for r in csv.DictReader(fh) if r.get("clip_id"))
    _measured_cache[str(p)] = (mtime, clips)
    return clips


def is_measured_clip(clip_id: str, cfg: dict | None = None) -> bool:
    """Clip thuộc thí nghiệm đo (theo bảng phân công) hoặc clip C/K."""
    return clip_id[:1] in MEASURED_PREFIX or clip_id in measured_clips(cfg)


def load_dotenv(path: Path | None = None) -> None:
    """Nạp ``KEY=VALUE`` từ .env vào biến môi trường (không ghi đè biến đã có)."""
    path = path or ROOT / ".env"
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def deep_merge(base: dict, override: dict) -> dict:
    out = dict(base)
    for k, v in (override or {}).items():
        out[k] = deep_merge(out[k], v) if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    return out


def load_config(path: str | Path | None = None) -> dict:
    cfg = yaml.safe_load(DEFAULT_CONFIG.read_text(encoding="utf-8"))
    if path:
        cfg = deep_merge(cfg, yaml.safe_load(Path(path).read_text(encoding="utf-8")) or {})
    return cfg


def set_dotted(cfg: dict, key: str, value) -> dict:
    """``set_dotted(cfg, "tracker.track_buffer", 20)`` trên bản sao."""
    out = json.loads(json.dumps(cfg))
    node = out
    parts = key.split(".")
    for p in parts[:-1]:
        node = node.setdefault(p, {})
    node[parts[-1]] = value
    return out


def git_commit() -> str | None:
    try:
        sha = subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
        dirty = subprocess.run(["git", "status", "--porcelain"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
        return sha + ("-dirty" if dirty else "")
    except (OSError, subprocess.CalledProcessError):
        return None


def write_run_json(path: Path, command: str, cfg: dict, started: datetime, extra: dict | None = None) -> Path:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    data = {
        "command": command,
        "argv": sys.argv[1:],
        "started": started.isoformat(timespec="seconds"),
        "seconds": round((datetime.now() - started).total_seconds(), 2),
        "git_commit": git_commit(),
        "python": sys.version.split()[0],
        "config": cfg,
    }
    if extra:
        data.update(extra)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    return path
