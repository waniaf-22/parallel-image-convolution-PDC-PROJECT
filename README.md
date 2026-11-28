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

Still to do: the benchmark numbers and graphs will go here after the full runs (`results/`, `figures/`).
