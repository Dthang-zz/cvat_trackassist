"""Fetch a reproducible, frame-sampled SVMOT sequence from Zenodo's range-enabled ZIP.

The full SVMOT archive is about 18 GB. This script reads the ZIP central directory
over HTTP Range and extracts only the selected sequence's images and GT frames.
Default is a 50-frame sample from held-out sequence ``seq_23_morning``. Its
source rate is 30 FPS and the default stride of five yields a 6 FPS sample.
"""

from __future__ import annotations

import argparse
import configparser
import io
import json
import re
import sys
import zipfile
from collections import OrderedDict, defaultdict
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[1]
RECORD = "https://zenodo.org/api/records/19468203"
ARCHIVE_URL = f"{RECORD}/files/svmot_data_v1.0.zip/content"
DOI = "10.5281/zenodo.19468203"
LICENSE = "CC BY-NC 4.0"
PAGE_SIZE = 1024 * 1024
CACHE_PAGES = 12

LABEL_MAP = {
    "car": "car",
    "van": "car",
    "truck": "truck",
    "trailer": "truck",
    "bus": "bus",
    "motorcycle": "motorcycle",
}


class HttpRangeFile(io.RawIOBase):
    """Small seekable file facade backed by cached HTTP byte-range requests."""

    def __init__(self, url: str):
        self.url = url
        self.session = requests.Session()
        self.size = int(self.session.head(url, allow_redirects=True, timeout=30).headers["Content-Length"])
        self.pos = 0
        self.pages: OrderedDict[int, bytes] = OrderedDict()

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, offset: int, whence: int = io.SEEK_SET):
        if whence == io.SEEK_CUR:
            offset += self.pos
        elif whence == io.SEEK_END:
            offset += self.size
        if offset < 0:
            raise ValueError("negative seek")
        self.pos = offset
        return offset

    def _page(self, page_no: int) -> bytes:
        if page_no in self.pages:
            self.pages.move_to_end(page_no)
            return self.pages[page_no]
        start = page_no * PAGE_SIZE
        end = min(self.size, start + PAGE_SIZE) - 1
        response = self.session.get(
            self.url, headers={"Range": f"bytes={start}-{end}"}, timeout=60
        )
        response.raise_for_status()
        if response.status_code != 206:
            raise RuntimeError(f"Zenodo did not honor byte range (HTTP {response.status_code})")
        content = response.content
        self.pages[page_no] = content
        if len(self.pages) > CACHE_PAGES:
            self.pages.popitem(last=False)
        return content

    def read(self, size: int = -1) -> bytes:
        if self.pos >= self.size:
            return b""
        if size is None or size < 0:
            size = self.size - self.pos
        size = min(size, self.size - self.pos)
        start, end = self.pos, self.pos + size
        parts = []
        while start < end:
            page_no = start // PAGE_SIZE
            page = self._page(page_no)
            off = start - page_no * PAGE_SIZE
            take = min(end - start, len(page) - off)
            if take <= 0:
                raise EOFError("short HTTP range response")
            parts.append(page[off : off + take])
            start += take
        self.pos = end
        return b"".join(parts)

    def close(self):
        self.session.close()
        super().close()


def _class_names(text: str) -> dict[int, str]:
    out = {}
    for index, line in enumerate(text.splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        parts = re.split(r"[\s,:]+", line)
        if parts[0].isdigit() and len(parts) > 1:
            out[int(parts[0])] = parts[-1].lower()
        else:
            out[index] = parts[-1].lower()
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--sequence", default="seq_23_morning")
    ap.add_argument("--clip", default="S01")
    ap.add_argument("--frames", type=int, default=50)
    ap.add_argument("--stride", type=int, default=5, help="source frames between sampled frames")
    ap.add_argument("--out", type=Path, default=ROOT / "runs" / "S01")
    args = ap.parse_args()
    if args.frames < 2 or args.stride < 1:
        raise SystemExit("--frames must be >= 2 and --stride >= 1")

    from trackassist.schema import Box, Clip, save_clip, track_from_dense

    base = f"data/{args.sequence}/"
    out = args.out.resolve()
    image_dir = out / "images"
    image_dir.mkdir(parents=True, exist_ok=True)
    with HttpRangeFile(ARCHIVE_URL) as remote, zipfile.ZipFile(remote) as archive:
        names = set(archive.namelist())
        seqinfo_name = base + "seqinfo.ini"
        gt_name = base + "gt/gt.txt"
        classes_name = "classes.txt"
        for required in (seqinfo_name, gt_name, classes_name):
            if required not in names:
                raise SystemExit(f"SVMOT archive is missing {required}")
        seqinfo_text = archive.read(seqinfo_name).decode("utf-8-sig")
        parser = configparser.ConfigParser()
        parser.read_string(seqinfo_text)
        seq = parser["Sequence"]
        n_source = int(seq["seqLength"])
        width, height = int(seq["imWidth"]), int(seq["imHeight"])
        source_fps = float(seq.get("frameRate", "25"))
        class_names = _class_names(archive.read(classes_name).decode("utf-8-sig"))
        gt_rows = []
        ignored: dict[int, list[list[float]]] = defaultdict(list)
        for line in archive.read(gt_name).decode("utf-8-sig").splitlines():
            fields = line.strip().split(",")
            if len(fields) < 8:
                continue
            frame, tid = int(float(fields[0])), int(float(fields[1]))
            x, y, w, h = map(float, fields[2:6])
            class_id = int(float(fields[7]))
            label_name = class_names.get(class_id, "")
            # MOT class 0 and classes outside this workflow's label taxonomy are
            # retained as ignore regions so they do not become false negatives.
            if class_id == 0 or label_name == "electric_transport":
                if w > 0 and h > 0:
                    ignored[frame].append([x, y, x + w, y + h])
                continue
            mapped = LABEL_MAP.get(label_name)
            if mapped is None:
                raise SystemExit(f"Unsupported SVMOT class {class_id}={label_name!r}; update LABEL_MAP explicitly")
            gt_rows.append((frame, tid, mapped, x, y, w, h))

        source_frames = [1 + i * args.stride for i in range(args.frames)]
        if source_frames[-1] > n_source:
            raise SystemExit(f"{args.sequence}: needs source frame {source_frames[-1]}, sequence has {n_source}")
        selected = set(source_frames)
        dense: dict[tuple[int, str], dict[int, Box]] = defaultdict(dict)
        for sf, source_id, label, x, y, w, h in gt_rows:
            if sf in selected:
                internal_f = (sf - 1) // args.stride
                dense[(source_id, label)][internal_f] = Box(internal_f, x, y, x + w, y + h)

        internal_tracks = []
        source_ids = {}
        for tid, (key, boxes) in enumerate(sorted(dense.items()), 1):
            source_id, label = key
            internal_tracks.append(track_from_dense(tid, label, boxes, args.frames))
            source_ids[tid] = str(source_id)

        for i, source_frame in enumerate(source_frames):
            member = f"{base}img/{source_frame:04d}.jpg"
            if member not in names:
                alternatives = [n for n in names if args.sequence in n and n.lower().endswith(".jpg")][:5]
                raise SystemExit(f"SVMOT archive is missing selected image {member}; examples={alternatives}")
            (image_dir / f"{i:06d}.jpg").write_bytes(archive.read(member))

        clip = Clip(args.clip, width, height, args.frames, internal_tracks)
        save_clip(clip, out / "gt.json")
        sampled_ignore = {
            str((sf - 1) // args.stride): boxes
            for sf, boxes in ignored.items()
            if sf in selected
        }
        (out / "ignore.json").write_text(json.dumps(sampled_ignore, indent=2) + "\n", encoding="utf-8")
        (out / "gt_source_ids.json").write_text(json.dumps(source_ids, indent=2), encoding="utf-8")
        (out / "source").mkdir(exist_ok=True)
        (out / "source" / "seqinfo.ini").write_text(seqinfo_text, encoding="utf-8")
        (out / "source" / "gt_sample.txt").write_text(
            "\n".join(",".join(map(str, row)) for row in gt_rows if row[0] in selected) + "\n",
            encoding="utf-8",
        )
        manifest = {
            "dataset": "SVMOT",
            "kind": "dataset",
            "name": f"SVMOT {args.sequence} (official test split)",
            "source": RECORD,
            "doi": DOI,
            "license": LICENSE,
            "split": "test",
            "sequence": args.sequence,
            "source_frames": source_frames,
            "source_fps": source_fps,
            "sample_fps": source_fps / args.stride,
            "frames": args.frames,
            "classes": sorted({t.label for t in internal_tracks}),
            "tracks": len(internal_tracks),
            "archive_url": ARCHIVE_URL,
        }
        (out / "source.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    print(
        f"{args.clip}: {args.frames} frames at {source_fps / args.stride:g} FPS, "
        f"{len(internal_tracks)} GT tracks, {sorted({t.label for t in internal_tracks})}; "
        f"sequence={args.sequence}, split=test -> {out}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
