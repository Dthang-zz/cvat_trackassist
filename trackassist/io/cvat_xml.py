"""Đọc/ghi CVAT for video 1.1 (``annotations.xml``).

Khi ghi bản nháp, mỗi track chỉ chứa keyframe và box ``outside`` đóng đoạn,
đúng như người dùng sẽ thấy trong CVAT (các frame giữa do CVAT nội suy).
Khi đọc file xuất từ CVAT, cờ ``keyframe`` của từng box được giữ nguyên để
đếm thao tác sửa.
"""

from __future__ import annotations

import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

from ..schema import LABELS, Box, Clip, Track

COLORS = {
    "pedestrian": "#ff4d4d",
    "rider": "#ff9f1c",
    "car": "#2ec4b6",
    "truck": "#3a86ff",
    "bus": "#8338ec",
    "motorcycle": "#ffbe0b",
    "bicycle": "#06d6a0",
}


def _flag(value: bool) -> str:
    return "1" if value else "0"


def to_xml(clip: Clip, task_name: str | None = None, labels: tuple[str, ...] = LABELS, source: str = "auto") -> str:
    root = ET.Element("annotations")
    ET.SubElement(root, "version").text = "1.1"
    meta = ET.SubElement(root, "meta")
    task = ET.SubElement(meta, "task")
    for tag, value in (
        ("name", task_name or clip.clip_id),
        ("size", str(clip.frames)),
        ("mode", "interpolation"),
        ("overlap", "0"),
        ("start_frame", "0"),
        ("stop_frame", str(clip.frames - 1)),
        ("frame_filter", ""),
    ):
        ET.SubElement(task, tag).text = value
    labels_el = ET.SubElement(task, "labels")
    for name in labels:
        lab = ET.SubElement(labels_el, "label")
        ET.SubElement(lab, "name").text = name
        ET.SubElement(lab, "color").text = COLORS.get(name, "#cccccc")
        ET.SubElement(lab, "type").text = "rectangle"
        ET.SubElement(lab, "attributes")
    size = ET.SubElement(meta, "original_size")
    ET.SubElement(size, "width").text = str(clip.width)
    ET.SubElement(size, "height").text = str(clip.height)

    for idx, track in enumerate(sorted(clip.tracks, key=lambda t: t.id)):
        if track.label not in labels:
            raise ValueError(f"track {track.id}: nhãn {track.label!r} không có trong danh sách lớp")
        tr = ET.SubElement(root, "track", id=str(idx), label=track.label, source=source)
        for b in track.sorted_boxes():
            if not b.keyframe:
                continue  # frame nội suy: CVAT tự tính lại
            ET.SubElement(
                tr,
                "box",
                frame=str(b.f),
                keyframe="1",
                outside=_flag(b.outside),
                occluded=_flag(b.occluded),
                xtl=f"{b.x1:.2f}",
                ytl=f"{b.y1:.2f}",
                xbr=f"{b.x2:.2f}",
                ybr=f"{b.y2:.2f}",
                z_order="0",
            )
    ET.indent(root, space="  ")
    return '<?xml version="1.0" encoding="utf-8"?>\n' + ET.tostring(root, encoding="unicode") + "\n"


def write_cvat_xml(clip: Clip, path: str | Path, task_name: str | None = None) -> Path:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(to_xml(clip, task_name), encoding="utf-8")
    return path


def _load_root(path: Path) -> ET.Element:
    if path.suffix.lower() == ".zip":
        with zipfile.ZipFile(path) as zf:
            member = next((n for n in zf.namelist() if n.replace("\\", "/").endswith("annotations.xml")), None)
            if member is None:
                raise ValueError(f"{path}: không có annotations.xml trong ZIP")
            return ET.fromstring(zf.read(member))
    return ET.parse(path).getroot()


def read_cvat_xml(path: str | Path, clip_id: str | None = None) -> Clip:
    """Đọc file CVAT for video 1.1 (``.xml`` hoặc ``.zip`` xuất từ CVAT)."""
    path = Path(path)
    root = _load_root(path)
    if root.tag != "annotations":
        raise ValueError(f"{path}: không phải file CVAT XML")
    if root.find("image") is not None:
        raise ValueError(f"{path}: đây là CVAT for images; hãy xuất 'CVAT for video 1.1'")
    meta = root.find("meta/job")
    if meta is None:
        meta = root.find("meta/task")
    start = int(meta.findtext("start_frame", "0")) if meta is not None else 0
    size_text = meta.findtext("size") if meta is not None else None
    stop_text = meta.findtext("stop_frame") if meta is not None else None
    if stop_text is not None:
        frames = int(stop_text) - start + 1
    elif size_text:
        frames = int(size_text)
    else:
        frames = 0
    width = int(root.findtext(".//original_size/width", "0") or 0)
    height = int(root.findtext(".//original_size/height", "0") or 0)
    name = clip_id or (meta.findtext("name") if meta is not None else None) or path.stem

    tracks = []
    max_frame = -1
    for tr in root.findall("track"):
        boxes = []
        for el in tr.findall("box"):
            if float(el.get("rotation", "0")) != 0:
                raise ValueError(f"track {tr.get('id')}: box xoay không được hỗ trợ")
            f = int(el.get("frame")) - start
            max_frame = max(max_frame, f)
            boxes.append(
                Box(
                    f=f,
                    x1=float(el.get("xtl")),
                    y1=float(el.get("ytl")),
                    x2=float(el.get("xbr")),
                    y2=float(el.get("ybr")),
                    keyframe=el.get("keyframe", "1") == "1",
                    outside=el.get("outside", "0") == "1",
                    occluded=el.get("occluded", "0") == "1",
                )
            )
        if boxes:
            tracks.append(Track(id=int(tr.get("id")), label=tr.get("label", "unknown"), boxes=boxes))
    if frames <= 0:
        frames = max_frame + 1
    return Clip(name, width, height, frames, tracks)
