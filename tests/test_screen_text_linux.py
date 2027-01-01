"""Linux OCR uses the local Tesseract CLI and preserves word geometry."""

import subprocess
from types import SimpleNamespace

from PIL import Image

from ultron.server import screen_text


def test_missing_tesseract_is_unavailable(monkeypatch):
    monkeypatch.setattr(screen_text.sys, "platform", "linux")

    def missing(*args, **kwargs):
        raise FileNotFoundError

    monkeypatch.setattr(subprocess, "run", missing)
    assert screen_text.ocr(Image.new("RGB", (100, 50))) is None


def test_tesseract_tsv_lines_and_scaled_boxes(monkeypatch):
    monkeypatch.setattr(screen_text.sys, "platform", "linux")
    tsv = (
        "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n"
        "1\t1\t0\t0\t0\t0\t0\t0\t200\t100\t-1\t\n"
        "5\t1\t1\t1\t1\t1\t20\t40\t10\t8\t90\tHi\n"
        "5\t1\t1\t1\t1\t2\t32\t40\t12\t8\t80\tthere\n"
        "5\t1\t1\t1\t2\t1\t2\t4\t6\t8\t70\tYo\n"
    )

    def run(command, **kwargs):
        assert command[0] == "tesseract"
        assert command[-3:] == ["--psm", "11", "tsv"]
        return SimpleNamespace(stdout=tsv, returncode=0)

    monkeypatch.setattr(subprocess, "run", run)
    assert screen_text.ocr(Image.new("RGB", (100, 50))) == [
        [["Hi", 10, 20, 5, 4], ["there", 16, 20, 6, 4]],
        [["Yo", 1, 2, 3, 4]],
    ]


def test_invalid_tsv_is_unavailable(monkeypatch):
    monkeypatch.setattr(screen_text.sys, "platform", "linux")
    monkeypatch.setattr(
        subprocess, "run", lambda *a, **k: SimpleNamespace(stdout="bad output", returncode=0)
    )
    assert screen_text.ocr(Image.new("RGB", (10, 10))) is None
