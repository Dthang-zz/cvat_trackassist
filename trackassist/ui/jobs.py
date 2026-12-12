"""Chạy lệnh ``trackassist`` trong tiến trình con và giữ log cho giao diện web.

Mỗi lần chỉ chạy một việc (``track`` dùng hết CPU). Một việc có thể gồm nhiều
lệnh nối nhau, ví dụ track → refine → qc; lệnh nào lỗi thì dừng ở đó.
"""

from __future__ import annotations

import itertools
import os
import subprocess
import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

MAX_LOG_LINES = 2000


@dataclass
class Job:
    id: int
    title: str
    commands: list[list[str]]
    clip: str | None = None
    status: str = "running"  # running | ok | error
    step: str | None = None  # lệnh con đang chạy, vd "track"
    step_no: int = 0  # lệnh thứ mấy trong commands, đếm từ 1
    log: list[str] = field(default_factory=list)
    started: float = field(default_factory=time.time)
    ended: float | None = None

    def to_dict(self, tail: int | None = 400) -> dict:
        lines = self.log if tail is None else self.log[-tail:]
        return {
            "id": self.id,
            "title": self.title,
            "clip": self.clip,
            "status": self.status,
            "step": self.step if self.status == "running" else None,
            "step_no": self.step_no,
            "n_steps": len(self.commands),
            "started": self.started,
            "ended": self.ended,
            "seconds": round((self.ended or time.time()) - self.started, 1),
            "log": "\n".join(lines),
        }


class JobRunner:
    def __init__(self, root: Path, config_path: str | None = None):
        self.root = Path(root)
        self.config_path = config_path
        self._jobs: dict[int, Job] = {}
        self._ids = itertools.count(1)
        self._lock = threading.Lock()

    def current(self) -> Job | None:
        with self._lock:
            return next((j for j in self._jobs.values() if j.status == "running"), None)

    def get(self, job_id: int) -> Job | None:
        return self._jobs.get(job_id)

    def recent(self, n: int = 10) -> list[Job]:
        return sorted(self._jobs.values(), key=lambda j: j.id, reverse=True)[:n]

    def start(self, title: str, commands: list[list[str]], clip: str | None = None) -> Job:
        with self._lock:
            busy = next((j for j in self._jobs.values() if j.status == "running"), None)
            if busy is not None:
                raise RuntimeError(f"Đang chạy “{busy.title}”. Đợi việc đó xong rồi chạy tiếp.")
            job = Job(next(self._ids), title, commands, clip)
            self._jobs[job.id] = job
        threading.Thread(target=self._run, args=(job,), daemon=True).start()
        return job

    def _argv(self, cmd: list[str]) -> list[str]:
        base = [sys.executable, "-m", "trackassist"]
        if self.config_path:
            base += ["--config", self.config_path]
        return base + cmd

    def _add(self, job: Job, line: str) -> None:
        # Thanh tiến trình dùng \r: chỉ giữ trạng thái cuối của dòng.
        line = line.rstrip("\n").split("\r")[-1]
        job.log.append(line)
        if len(job.log) > MAX_LOG_LINES:
            del job.log[: len(job.log) - MAX_LOG_LINES]

    def _run(self, job: Job) -> None:
        env = dict(os.environ, PYTHONUNBUFFERED="1", PYTHONIOENCODING="utf-8")
        status = "ok"
        try:
            for i, cmd in enumerate(job.commands, 1):
                job.step, job.step_no = cmd[0], i
                self._add(job, "$ trackassist " + " ".join(cmd))
                proc = subprocess.Popen(
                    self._argv(cmd),
                    cwd=self.root,
                    env=env,
                    stdin=subprocess.DEVNULL,  # lệnh cần nhập tay (vd mật khẩu CVAT) sẽ báo lỗi thay vì treo
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                )
                assert proc.stdout is not None
                for line in proc.stdout:
                    self._add(job, line)
                code = proc.wait()
                if code != 0:
                    self._add(job, f"Lệnh dừng với mã lỗi {code}.")
                    status = "error"
                    break
        except OSError as exc:
            self._add(job, f"Không chạy được lệnh: {exc}")
            status = "error"
        job.ended = time.time()
        job.status = status
