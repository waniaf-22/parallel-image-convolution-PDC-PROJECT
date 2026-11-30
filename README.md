# Parallel Image Convolution (OpenMP)

PDC semester project. Wania Fatima (23K-0646), Amna Khan (23K-0856), Kissa Zehra (23K-0706)

We implemented four image filters in C (Gaussian blur, sharpen, Sobel edge detection and
Laplacian), wrote a plain sequential version of each, and then parallelized them with OpenMP
in a few different ways so we could compare them. We measured everything on one 20000x20000
image and on a batch of 4K images.

## Folder layout

```
src/
  image.c/h      loading/saving with stb_image, synthetic test image, rgb -> gray
  filters.c/h    the kernels and the actual convolution loop (filter_rect)
  conv.c/h       sequential + the OpenMP versions (rows / tiles / pixels)
  bench.c        single big image benchmark
  batch.c        many-images benchmark (outer vs inner vs nested parallelism)
  demo.c         writes before/after pictures
scripts/
  run_experiments.py   runs all experiments, writes results/*.csv
  plot_results.py      makes the graphs in figures/
third_party/     stb_image.h, stb_image_write.h (public domain)
results/         csv files from our runs
figures/         graphs
samples/         before/after images
```

## Building

You need gcc with OpenMP. On Windows we used WinLibs (MinGW-w64 GCC 16.2) and on Linux any gcc works.

```
mingw32-make        # windows
make                # linux
```

This gives you `bench`, `batch` and `demo`. The flags are `-O3 -march=native -fopenmp`.

## Running

Before/after pictures (uses a generated test picture if you don't give it a photo):

```
demo
demo myphoto.jpg samples
```

Single image benchmark. Every parallel result is compared byte by byte with the sequential output,
and the `check` column says `ok` if they match.

```
bench -n 20000 -f all -m rows -s static -t 1,2,4,8,16
bench -n 10000 -f blur -m rows,tiles -s static,dynamic,guided -t 1,2,4,8 -T 256x64
bench -i photo.jpg -f sobel --save out
```

Batch benchmark:

```
batch -N 500 -n 3840x2160 -f blur -t 1,2,4,8,16
batch --gen dataset -N 2000            # write 2000 4K jpgs to a folder
batch -d dataset -N 2000 -f sobel      # then run on the folder
```

All experiments + graphs:

```
python scripts/run_experiments.py      # --quick for smaller sizes
python scripts/plot_results.py
```

## How it works

**Filters.** Blur uses a k x k Gaussian (sigma picked the same way OpenCV does when sigma = 0, k is
a parameter so we could test 3x3 up to 25x25). Sharpen is the usual 3x3 `[0 -1 0; -1 5 -1; 0 -1 0]`.
Sobel and Laplacian run on the grayscale image. Sobel computes gx and gy in integers and outputs
`sqrt(gx^2 + gy^2)`, and Laplacian uses the 8-neighbour kernel and takes the absolute value. Pixels
outside the image are clamped to the nearest edge pixel.

**Memory.** The image is one flat `unsigned char` array (RGB interleaved, row major). All the
filters go through one function, `filter_rect(in, out, filter, y0, y1, x0, x1)`, that computes a
rectangle of the output. It has a fast path for interior pixels (no bounds checks), and only the
border pixels go through the clamping code.

**Parallel versions.** Since every output pixel only reads the input, there are no data races and
no locks are needed. The only thing that changes between versions is how the output is split:

| mode     | one loop iteration is | notes |
|----------|-----------------------|-------|
| `seq`    | the whole image       | baseline, no OpenMP |
| `rows`   | one output row        | `#pragma omp parallel for schedule(runtime)` |
| `tiles`  | one TW x TH tile      | `collapse(2)` over tile indices (cache blocking) |
| `pixels` | one pixel             | `collapse(2)` over y,x. Included to show what too-fine granularity costs |

We use `schedule(runtime)` so one binary can test static, dynamic and guided (with any chunk size)
through `omp_set_schedule`.

For the batch we compare:
- **outer**: `parallel for schedule(dynamic,1)` over the images, and each image is filtered sequentially
- **inner**: images processed one after another, each one using the parallel `rows` version
- **nested**: T/2 outer threads, each running an inner team of 2 (`omp_set_max_active_levels(2)`)

**Correctness.** The parallel code calls the exact same per-pixel code in the same order inside
each pixel, so the output must be identical to the sequential output, not just close. `bench` checks this for
every run, and `batch` compares a checksum of all outputs. We also tested with odd sizes
(3001x1999, tile 100x37, dynamic chunk 7) so the edge tiles and leftover rows get exercised. All
108 combinations matched.

## Test machine

Intel Core i5-1145G7 (4 cores / 8 threads, 2.6 GHz base), 16 GB RAM, Windows 11, GCC 16.2 (WinLibs),
plugged in. Times are the median of 3 runs. The 16-thread runs use more threads than the CPU has
hardware threads, which we included on purpose to see the effect.

## Results

These numbers come from `python scripts/run_experiments.py --quick` (8000x8000 main image,
4000x4000 for the schedule/mode/kernel tests, 40 4K images for the batch). Raw data is in `results/`
and the graphs are in `figures/`. Every parallel output matched the sequential one (`correct = 1`
in all csv files). The full-size run (20000x20000, 500 images) uses the same commands without `--quick`.

**Thread scaling (rows, static, 8000x8000).** Speedup at 8 threads is only about 2.7x for blur, sharpen,
Sobel and Laplacian, and 16 threads gives no extra gain (2.7 to 2.85x). The machine has 4 cores / 8 threads,
and these filters do little work per byte loaded, so they are limited by memory bandwidth and by
hyper-threading sharing cores rather than by the parallel code.

| filter    | 1 thread (s) | 8 threads (s) | speedup | efficiency |
|-----------|--------------|---------------|---------|------------|
| blur 5x5  | 3.63         | 1.32          | 2.73    | 0.34       |
| sharpen   | 1.71         | 0.63          | 2.81    | 0.35       |
| sobel     | 0.28         | 0.10          | 2.73    | 0.34       |
| laplacian | 0.96         | 0.36          | 2.69    | 0.34       |

**Schedules.** static, static:1, dynamic, dynamic:16 and guided all land between 2.63x and 2.70x at 8 threads
(blur 5x5, 4000x4000). Every row costs the same, so the schedule makes no real difference and static is
the cheapest choice.

**Rows vs tiles vs pixels.** Tiles of 256x64 and 64x64 match the row version (2.65x at 8 threads, blur 7x7).
Very wide flat tiles (1024x16) and 512x256 tiles were clearly worse in the single-thread time
(5.5 s and 5.1 s against 1.5 s), so tile shape matters. Per-pixel parallelism is slower than rows
(3.6x vs 4.3x with static, 2.1x with dynamic at 8 threads on 2000x2000), because each iteration is tiny and
the scheduling overhead is visible.

**Batch of 4K images.** For blur the three strategies end up close (outer 4.4x, inner 3.9x, nested 4.1x at 8
threads). For Sobel, outer is best (4.5x vs 3.6x for inner), since splitting one cheap image across threads
costs more than processing whole images independently. Nested is about the same as outer.

**Caveats.** The kernel-size test (`results/kernel.csv`) is noisy: for example the sequential 9x9 blur took
10.1 s and the 15x15 blur 8.8 s, and the 25x25 row version at 1 thread was slower than sequential. This was
probably caused by other load and CPU throttling on the laptop, so those rows should be re-run on a quiet
machine (`python scripts/run_experiments.py --quick --only kernel`) before drawing conclusions from them.
Times are medians of 3 runs on a single laptop.

Graphs: `figures/speedup_vs_threads.png`, `efficiency_vs_threads.png`, `time_vs_threads.png`, `schedules.png`,
`rows_vs_tiles.png`, `granularity.png`, `kernel_size.png`, `kernel_time.png`, `speedup_vs_size.png`,
`batch_strategies.png`.
