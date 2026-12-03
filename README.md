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

Watch the cores work (CPU load per core with 1 thread, then 8 threads):

```
powershell -ExecutionPolicy Bypass -File scripts/live_demo.ps1
```

All experiments + graphs:

```
python scripts/run_experiments.py      # --quick for smaller sizes
python scripts/plot_results.py
```

## Simulation

`simulation/index.html` is a small page where you can watch the threads work. It runs the same convolution on real
Web Workers in your browser: choose a filter, thread count, rows or tiles, and a schedule, press Run, and see which thread
computes which part of the picture, a live timeline, the speedup and a check that the result matches the 1-thread result.
Open the file in Chrome, Edge or Firefox. If it does not start from a double click, serve the folder:

```
cd simulation
python -m http.server 8000      # then open http://localhost:8000
```

It runs in the browser, so its numbers will not match the C and OpenMP results.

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

Raw data is in `results/` and the graphs are in `figures/`. How the numbers are made: every setting
is run once as a warm-up and then 3 times. Speedup uses the fastest of the 3 runs (the laptop is noisy), and the
csv files keep the median as well. The thread-scaling test uses 8000x8000. The other tests use smaller
images (given below) because the biggest runs take hours. We also ran thread scaling once on 20000x20000
(`results/scaling_20000.csv`).

**Correctness.** The parallel output matched the sequential output in every run that checked it. The
scaling runs were done with `--no-check` to save memory, so in those csv files the `correct` column is 1 only
because nothing was compared. We checked the same 8000x8000 rows/static/8 threads runs separately afterwards and all
four filters matched. Newer runs write -1 in that column when the check is skipped.

**Thread scaling (rows, static, 8000x8000).** At 8 threads the speedup is about 2.7x to 3.2x and 16 threads adds
almost nothing. The CPU has 4 cores and 8 hardware threads, and these filters read a lot of memory for little
arithmetic, so memory speed and hyper-threading are the limit, not the code.

| filter    | sequential (s) | 8 threads (s) | speedup | efficiency |
|-----------|----------------|---------------|---------|------------|
| blur 5x5  | 2.66           | 1.00          | 2.65    | 0.33       |
| sharpen   | 1.65           | 0.51          | 3.24    | 0.41       |
| sobel     | 0.261          | 0.082         | 3.18    | 0.40       |
| laplacian | 1.01           | 0.35          | 2.88    | 0.36       |

On 20000x20000 sharpen, Sobel and Laplacian got 4.2x to 4.5x at 8 threads, so bigger images scale a bit better.
The blur result from that run (1.4x) looks wrong, probably from background load, so we don't use it.

**Schedules (blur 5x5 and Sobel, 4000x4000).** static, static:1, dynamic, dynamic:16 and guided are all within a few
percent of each other (blur about 3.4x, Sobel 3.8x to 4.1x at 8 threads). Every row costs the same, so there is
nothing for dynamic to balance and static is the cheapest.

**Rows vs tiles vs pixels.** Tiles of 64x64, 256x64 and 512x256 are about as fast as plain rows (3.2x to 3.4x
at 8 threads, blur 7x7, 4000x4000). Per-pixel tasks are much worse: on 2000x2000 with dynamic scheduling it only
reaches 1.3x, against 3.4x for rows, because the scheduling cost is bigger than the work in one pixel.

**Kernel size (blur, 4000x4000).** Bigger kernels scale a bit better (2.5x to 3.6x for 5x5 up to 25x25 at 8 threads)
because each loaded byte is used more. The 3x3 result (6.5x) is not believable: its sequential time was slower than
the 5x5 one, so that is noise. This test should be repeated on a quiet machine.

**Image size (1000 to 8000).** Sobel looked better on the smallest image (5.0x at 1000x1000, 3.6x at 8000x8000).
We did not expect that. A 1000x1000 Sobel takes only a few milliseconds, so timer resolution and cache effects
probably explain it.

**Batch of 4K images (40 images).** At 8 threads outer is best for Sobel (4.2x, against 3.5x for inner and 3.7x for
nested). For blur they are close (3.3x, 3.0x, 3.2x). Nested did not help.

**Limits.** Everything was measured on one 4-core laptop under Windows, the timings are noisy, and the size, kernel and
batch tests used reduced sizes (the batch has 40 images, not 500).

Graphs: `figures/speedup_vs_threads.png`, `efficiency_vs_threads.png`, `time_vs_threads.png`, `schedules.png`,
`rows_vs_tiles.png`, `granularity.png`, `kernel_size.png`, `kernel_time.png`, `speedup_vs_size.png`,
`batch_strategies.png`.
