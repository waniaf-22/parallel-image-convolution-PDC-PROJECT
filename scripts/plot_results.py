"""
Makes the graphs for the report from the csv files in results/.
Needs matplotlib (pip install matplotlib). Output goes to figures/.
"""
import csv
import os
from collections import defaultdict

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = os.path.join(ROOT, "results")
FIG = os.path.join(ROOT, "figures")

plt.rcParams.update({
    "figure.figsize": (6.4, 4.2),
    "axes.grid": True,
    "grid.alpha": 0.3,
    "axes.spines.top": False,
    "axes.spines.right": False,
    "font.size": 10,
})


def load(name):
    path = os.path.join(RES, name)
    if not os.path.exists(path):
        print("skipping, no", name)
        return None
    with open(path, newline="") as f:
        return list(csv.DictReader(f))


def save(fig, name):
    fig.tight_layout()
    fig.savefig(os.path.join(FIG, name), dpi=150)
    plt.close(fig)
    print("wrote figures/" + name)


def series(rows, key_fn, x="threads", y="speedup"):
    """group rows -> {key: [(x, y), ...]} sorted by x"""
    d = defaultdict(list)
    for r in rows:
        d[key_fn(r)].append((float(r[x]), float(r[y])))
    return {k: sorted(v) for k, v in d.items()}


def seq_time(rows, **match):
    for r in rows:
        if r["mode"] == "seq" and all(r[k] == v for k, v in match.items()):
            return float(r["time_median"])
    return None


def ideal_line(ax, xs):
    ax.plot(xs, xs, "k--", lw=1, alpha=0.5, label="ideal")


def thread_axis(ax, xs):
    ax.set_xscale("log", base=2)
    ax.set_xticks(xs)
    ax.set_xticklabels([str(int(x)) for x in xs])
    ax.set_xlabel("threads")


def plot_scaling():
    rows = load("scaling.csv")
    if not rows:
        return
    par = [r for r in rows if r["mode"] != "seq"]
    size = f'{rows[0]["width"]}x{rows[0]["height"]}'
    xs = sorted({float(r["threads"]) for r in par})

    # execution time, seq shown as the 1-thread reference
    fig, ax = plt.subplots()
    for f, pts in series(par, lambda r: r["filter"], y="time_median").items():
        ax.plot([p[0] for p in pts], [p[1] for p in pts], "o-", label=f)
    thread_axis(ax, xs)
    ax.set_ylabel("time (s)")
    ax.set_title(f"Execution time, {size} image, rows/static")
    ax.legend()
    save(fig, "time_vs_threads.png")

    for metric, fname, title in [("speedup", "speedup_vs_threads.png", "Speedup"),
                                 ("efficiency", "efficiency_vs_threads.png", "Efficiency")]:
        fig, ax = plt.subplots()
        if metric == "speedup":
            ideal_line(ax, xs)
        for f, pts in series(par, lambda r: r["filter"], y=metric).items():
            ax.plot([p[0] for p in pts], [p[1] for p in pts], "o-", label=f)
        thread_axis(ax, xs)
        ax.set_ylabel(metric)
        if metric == "efficiency":
            ax.set_ylim(0, 1.1)
        ax.set_title(f"{title} vs threads ({size})")
        ax.legend()
        save(fig, fname)


def plot_schedules():
    rows = load("schedules.csv")
    if not rows:
        return
    par = [r for r in rows if r["mode"] != "seq"]
    filters = sorted({r["filter"] for r in par})
    fig, axes = plt.subplots(1, len(filters), figsize=(5.2 * len(filters), 4), squeeze=False)
    for ax, f in zip(axes[0], filters):
        sub = [r for r in par if r["filter"] == f]
        xs = sorted({float(r["threads"]) for r in sub})
        ideal_line(ax, xs)
        for s, pts in series(sub, lambda r: r["schedule"]).items():
            ax.plot([p[0] for p in pts], [p[1] for p in pts], "o-", label=s)
        thread_axis(ax, xs)
        ax.set_ylabel("speedup")
        ax.set_title(f"{f}: loop schedules")
        ax.legend(fontsize=8)
    save(fig, "schedules.png")


def plot_modes():
    rows = load("modes.csv")
    if rows:
        par = [r for r in rows if r["mode"] != "seq"]
        xs = sorted({float(r["threads"]) for r in par})
        fig, ax = plt.subplots()
        ideal_line(ax, xs)
        label = lambda r: "rows" if r["mode"] == "rows" else f'tiles {r["tile"]}'
        for k, pts in sorted(series(par, label).items()):
            ax.plot([p[0] for p in pts], [p[1] for p in pts], "o-", label=k)
        thread_axis(ax, xs)
        ax.set_ylabel("speedup")
        ax.set_title(f'Row vs tiled decomposition ({rows[0]["width"]}x{rows[0]["height"]}, blur {rows[0]["ksize"]}x{rows[0]["ksize"]})')
        ax.legend(fontsize=8)
        save(fig, "rows_vs_tiles.png")

    rows = load("pixels.csv")
    if rows:
        par = [r for r in rows if r["mode"] != "seq"]
        fig, ax = plt.subplots()
        for k, pts in sorted(series(par, lambda r: f'{r["mode"]}/{r["schedule"]}', y="time_median").items()):
            ax.plot([p[0] for p in pts], [p[1] for p in pts], "o-", label=k)
        ts = seq_time(rows)
        if ts:
            ax.axhline(ts, color="k", ls=":", label="sequential")
        xs = sorted({float(r["threads"]) for r in par})
        thread_axis(ax, xs)
        ax.set_ylabel("time (s)")
        ax.set_title("Task granularity: one row vs one pixel per iteration")
        ax.legend(fontsize=8)
        save(fig, "granularity.png")


def plot_kernel():
    rows = load("kernel.csv")
    if not rows:
        return
    par = [r for r in rows if r["mode"] != "seq"]
    xs = sorted({float(r["threads"]) for r in par})
    fig, ax = plt.subplots()
    ideal_line(ax, xs)
    groups = series(par, lambda r: int(r["ksize"]))
    for k in sorted(groups):
        pts = groups[k]
        ax.plot([p[0] for p in pts], [p[1] for p in pts], "o-", label=f"{k}x{k}")
    thread_axis(ax, xs)
    ax.set_ylabel("speedup")
    ax.set_title("Gaussian blur: effect of kernel size")
    ax.legend(title="kernel")
    save(fig, "kernel_size.png")

    # sequential cost per pixel grows ~ k^2
    seq = sorted((int(r["ksize"]), float(r["time_median"])) for r in rows if r["mode"] == "seq")
    fig, ax = plt.subplots()
    ax.plot([k for k, _ in seq], [t for _, t in seq], "o-", label="sequential")
    best = defaultdict(lambda: 1e9)
    for r in par:
        best[int(r["ksize"])] = min(best[int(r["ksize"])], float(r["time_median"]))
    ax.plot(sorted(best), [best[k] for k in sorted(best)], "s-", label="best parallel")
    ax.set_xlabel("kernel size k (k x k)")
    ax.set_ylabel("time (s)")
    ax.set_title("Time vs kernel size")
    ax.legend()
    save(fig, "kernel_time.png")


def plot_sizes():
    rows = load("sizes.csv")
    if not rows:
        return
    par = [r for r in rows if r["mode"] != "seq"]
    maxt = max(int(r["threads"]) for r in par)
    fig, ax = plt.subplots()
    for f in sorted({r["filter"] for r in par}):
        for t in sorted({int(r["threads"]) for r in par}):
            if t not in (2, 4, 8, maxt):
                continue
            pts = sorted((int(r["width"]), float(r["speedup"])) for r in par
                         if r["filter"] == f and int(r["threads"]) == t)
            ax.plot([p[0] for p in pts], [p[1] for p in pts], "o-", label=f"{f}, {t} thr")
    ax.set_xlabel("image side N (N x N pixels)")
    ax.set_ylabel("speedup")
    ax.set_title("Speedup vs image size")
    ax.legend(fontsize=8, ncol=2)
    save(fig, "speedup_vs_size.png")


def plot_batch():
    rows = load("batch.csv")
    if not rows:
        return
    par = [r for r in rows if r["strategy"] != "seq"]
    filters = sorted({r["filter"] for r in par})
    fig, axes = plt.subplots(1, len(filters), figsize=(5.2 * len(filters), 4), squeeze=False)
    for ax, f in zip(axes[0], filters):
        sub = [r for r in par if r["filter"] == f]
        xs = sorted({float(r["threads"]) for r in sub})
        ideal_line(ax, xs)
        for s, pts in series(sub, lambda r: r["strategy"]).items():
            ax.plot([p[0] for p in pts], [p[1] for p in pts], "o-", label=s)
        thread_axis(ax, xs)
        ax.set_ylabel("speedup")
        ax.set_title(f'Batch of {sub[0]["images"]} 4K images, {f}')
        ax.legend()
    save(fig, "batch_strategies.png")


def print_table():
    rows = load("scaling.csv")
    if not rows:
        return
    print("\nscaling.csv summary (median times)")
    print(f'{"filter":<10}{"thr":>4}{"time":>10}{"speedup":>9}{"eff":>7}')
    for r in rows:
        print(f'{r["filter"]:<10}{r["threads"]:>4}{float(r["time_median"]):>10.3f}'
              f'{float(r["speedup"]):>9.2f}{float(r["efficiency"]):>7.2f}')


if __name__ == "__main__":
    os.makedirs(FIG, exist_ok=True)
    plot_scaling()
    plot_schedules()
    plot_modes()
    plot_kernel()
    plot_sizes()
    plot_batch()
    print_table()
