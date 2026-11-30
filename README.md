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

The main thread-scaling test uses an 8000x8000 image and the other tests use smaller images (stated in each paragraph), with 3 runs per setting (median). Raw data is in `results/`, graphs are in `figures/`. Every parallel output matched the
sequential one (`correct = 1` in every csv). We first tried 20000x20000 for the thread-scaling test
and kept that data in `results/scaling_20000.csv`, but we used 8000x8000 for everything else because
the big image makes each run take minutes.

**Thread scaling (rows, static, 8000x8000).** At 8 threads the speedup is 2.7x to 3.2x, and 16 threads
adds almost nothing. The machine has 4 cores / 8 hardware threads and these filters do little work per
byte loaded, so memory bandwidth and hyper-threading limit the speedup, not the parallel code.

| filter    | 1 thread (s) | 8 threads (s) | speedup | efficiency |
|-----------|--------------|---------------|---------|------------|
| blur 5x5  | 3.17         | 1.02          | 2.65    | 0.33       |
| sharpen   | 1.70         | 0.52          | 3.24    | 0.41       |
| sobel     | 0.29         | 0.084         | 3.18    | 0.40       |
| laplacian | 1.00         | 0.38          | 2.88    | 0.36       |

On the 20000x20000 image (`scaling_20000.csv`) sharpen, Sobel and Laplacian reached 4.2x to 4.5x at 8
threads, so larger images scale somewhat better. The blur number from that run (1.4x) looks disturbed by
background load or throttling and should not be trusted.

**Schedules (blur and Sobel, 4000x4000).** static, static:1, dynamic, dynamic:16 and guided are all
within a few percent of each other (about 3.4x for blur, 3.8x to 4.1x for Sobel at 8 threads). Every row
costs the same, so the schedule hardly matters and static is the cheapest choice.

**Rows vs tiles vs pixels.** Tiles of 64x64, 256x64 and 512x256 are about the same as plain rows
(3.2x to 3.4x at 8 threads, blur 7x7, 4000x4000). Per-pixel parallelism is worse: with dynamic scheduling it only
reaches 1.3x on 2000x2000 against 3.4x for rows (static pixels: 2.8x), because each iteration is tiny and the scheduling
overhead dominates. At one thread the tile shape also matters: 512x256 took 1.66 s against 1.33 s for
256x64 (4000x4000).

**Kernel size (blur, 4000x4000).** Bigger kernels do more work per loaded byte, so scaling improves with size
(2.5x to 3.6x for 5x5 to 25x25). The 3x3 row (6.5x) is not believable because its sequential baseline was
slower than the 5x5 one, which is measurement noise on the laptop. Re-run on a quiet machine before quoting it.

**Image size.** Small images scale better for the cheap Sobel filter in this run (5.0x at 1000x1000 against
3.6x at 8000x8000), which is the opposite of what we expected; the sequential times at 1000x1000 are only a few
milliseconds, so these are easily distorted by timer resolution and cache effects.

**Batch of 4K images (40 images).** At 8 threads, outer parallelism (one image per thread) is best for Sobel
(4.2x against 3.5x for inner and 3.7x for nested). For blur all three are close (3.3x, 3.0x, 3.2x).
Splitting one cheap image across threads costs more than processing whole images independently.

**Caveats.** All data comes from one laptop with 4 cores, the timings are noisy (we saw a few odd values,
noted above), and the batch used 40 images and the size/kernel tests used reduced sizes to keep the runs
short.

Graphs: `figures/speedup_vs_threads.png`, `efficiency_vs_threads.png`, `time_vs_threads.png`, `schedules.png`,
`rows_vs_tiles.png`, `granularity.png`, `kernel_size.png`, `kernel_time.png`, `speedup_vs_size.png`,
`batch_strategies.png`.
