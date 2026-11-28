"""
Runs all the experiments from the proposal and dumps csv files in results/.
Plots are made separately by plot_results.py.

    python scripts/run_experiments.py            # full sizes (takes a while)
    python scripts/run_experiments.py --quick    # smaller sizes, few minutes
    python scripts/run_experiments.py --only scaling batch
"""
import argparse
import os
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXE = ".exe" if os.name == "nt" else ""
BENCH = os.path.join(ROOT, "bench" + EXE)
BATCH = os.path.join(ROOT, "batch" + EXE)
RESULTS = os.path.join(ROOT, "results")


def run(cmd):
    print(">", " ".join(os.path.basename(c) if i == 0 else c for i, c in enumerate(cmd)), flush=True)
    t = time.time()
    r = subprocess.run(cmd, cwd=ROOT)
    if r.returncode != 0:
        print("command failed with code", r.returncode)
        sys.exit(1)
    print(f"  ({time.time() - t:.0f}s)\n", flush=True)


def csv(name, fresh):
    path = os.path.join(RESULTS, name)
    if fresh and os.path.exists(path):
        os.remove(path)
    return path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true", help="smaller problem sizes")
    ap.add_argument("--threads", default="1,2,4,8,16")
    ap.add_argument("--reps", default="3")
    ap.add_argument("--only", nargs="*", help="scaling schedules modes kernel sizes batch")
    ap.add_argument("--keep", action="store_true", help="append to old csv files instead of replacing")
    a = ap.parse_args()

    for exe in (BENCH, BATCH):
        if not os.path.exists(exe):
            print("build first (make / mingw32-make), missing", exe)
            sys.exit(1)
    os.makedirs(RESULTS, exist_ok=True)

    big = "8000" if a.quick else "20000"
    mid = "4000" if a.quick else "10000"
    small = "2000" if a.quick else "4000"
    sizes = ["1000", "2000", "4000", "8000"] if a.quick else ["2000", "5000", "10000", "15000", "20000"]
    n_batch = "40" if a.quick else "500"
    T, R = a.threads, a.reps
    fresh = not a.keep
    todo = set(a.only or ["scaling", "schedules", "modes", "kernel", "sizes", "batch"])

    # 1. main result: every filter, rows + static, varying threads, on the big image
    if "scaling" in todo:
        out = csv("scaling.csv", fresh)
        run([BENCH, "-n", big, "-f", "all", "-m", "rows", "-s", "static", "-t", T, "-r", R, "--no-check", "-o", out])

    # 2. static vs dynamic vs guided (and chunk sizes) for row parallel version
    if "schedules" in todo:
        out = csv("schedules.csv", fresh)
        run([BENCH, "-n", mid, "-f", "blur,sobel", "-m", "rows",
             "-s", "static,static:1,dynamic,dynamic:16,guided", "-t", T, "-r", R, "-o", out])

    # 3. rows vs tiles (cache blocking) vs per pixel, plus a few tile shapes
    if "modes" in todo:
        out = csv("modes.csv", fresh)
        run([BENCH, "-n", mid, "-f", "blur", "-k", "7", "-m", "rows,tiles", "-s", "static",
             "-t", T, "-r", R, "-o", out])
        for tile in ["64x64", "1024x16", "512x256"]:
            run([BENCH, "-n", mid, "-f", "blur", "-k", "7", "-m", "tiles", "-s", "static", "-T", tile,
                 "-t", T, "-r", R, "--no-check", "-o", out])
        # per-pixel tasks are slow, so a smaller image is enough to show the point
        run([BENCH, "-n", small, "-f", "blur", "-k", "7", "-m", "rows,pixels", "-s", "static,dynamic",
             "-t", T, "-r", R, "-o", csv("pixels.csv", fresh)])

    # 4. heavier kernels = more work per byte loaded = better scaling
    if "kernel" in todo:
        out = csv("kernel.csv", fresh)
        for k in ["3", "5", "9", "15", "25"]:
            run([BENCH, "-n", mid, "-f", "blur", "-k", k, "-m", "rows", "-s", "static",
                 "-t", T, "-r", R, "-o", out])

    # 5. image size
    if "sizes" in todo:
        out = csv("sizes.csv", fresh)
        for n in sizes:
            run([BENCH, "-n", n, "-f", "blur,sobel", "-m", "rows", "-s", "static",
                 "-t", T, "-r", R, "-o", out])

    # 6. batch of 4K images: outer vs inner vs nested
    if "batch" in todo:
        out = csv("batch.csv", fresh)
        for f in ["blur", "sobel"]:
            run([BATCH, "-N", n_batch, "-n", "3840x2160", "-f", f, "-t", T, "-o", out])

    print("done. now run: python scripts/plot_results.py")


if __name__ == "__main__":
    main()
