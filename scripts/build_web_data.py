"""Turns the csv files in results/ into web/data.js so the web page works when opened by double click."""
import csv, json, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = os.path.join(ROOT, "results")
NAMES = ["scaling", "scaling_20000", "schedules", "modes", "pixels", "kernel", "sizes", "batch"]

def num(v):
    try:
        f = float(v)
        return int(f) if f.is_integer() and "." not in v else f
    except ValueError:
        return v

data = {}
for n in NAMES:
    path = os.path.join(RES, n + ".csv")
    if not os.path.exists(path):
        continue
    with open(path, newline="") as f:
        data[n] = [{k: num(v) for k, v in row.items()} for row in csv.DictReader(f)]

with open(os.path.join(ROOT, "web", "data.js"), "w") as f:
    f.write("window.DATA = " + json.dumps(data, separators=(",", ":")) + ";\n")
print("wrote web/data.js", {k: len(v) for k, v in data.items()})
