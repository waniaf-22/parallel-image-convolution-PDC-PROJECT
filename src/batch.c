/*
 * batch - many-images workload
 *
 * Compares three ways of using the threads on a batch of photos:
 *   outer  : each thread takes whole images (parallel over the image loop)
 *   inner  : images one by one, each image filtered by all threads (rows mode)
 *   nested : outer team of T/2 threads, each with an inner team of 2
 *
 * Images come either from a folder (-d) or from an in-memory pool of
 * synthetic 4K frames (default), so disk speed doesnt hide the compute.
 * --gen writes a folder of synthetic jpgs if you want to test the -d path.
 */
#include <dirent.h>
#include <omp.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#include "common.h"
#include "conv.h"

#define POOL 8

typedef enum { S_SEQ, S_OUTER, S_INNER, S_NESTED } Strategy;
static const char *sname[] = { "seq", "outer", "inner", "nested" };

typedef struct {
    int n;                 /* number of images in the batch */
    char **files;          /* folder mode */
    Image pool[POOL];      /* synthetic mode */
    int npool;
    const Filter *f;
    const char *savedir;
} Batch;

static int is_image(const char *name)
{
    const char *dot = strrchr(name, '.');
    if (!dot) return 0;
    char ext[8] = { 0 };
    for (int i = 0; i < 7 && dot[i + 1]; i++) {
        char c = dot[i + 1];
        ext[i] = (c >= 'A' && c <= 'Z') ? c + 32 : c;
    }
    return !strcmp(ext, "jpg") || !strcmp(ext, "jpeg") || !strcmp(ext, "png") || !strcmp(ext, "bmp");
}

static int cmp_str(const void *a, const void *b)
{
    return strcmp(*(char *const *)a, *(char *const *)b);
}

static int list_dir(const char *dir, char ***out, int limit)
{
    DIR *d = opendir(dir);
    if (!d) return -1;
    int cap = 256, n = 0;
    char **v = malloc(cap * sizeof(char *));
    struct dirent *e;
    while ((e = readdir(d)) != NULL) {
        if (!is_image(e->d_name)) continue;
        if (n == cap) { cap *= 2; v = realloc(v, cap * sizeof(char *)); }
        size_t len = strlen(dir) + strlen(e->d_name) + 2;
        v[n] = malloc(len);
        snprintf(v[n], len, "%s/%s", dir, e->d_name);
        n++;
    }
    closedir(d);
    qsort(v, n, sizeof(char *), cmp_str);
    if (limit > 0 && n > limit) {
        for (int i = limit; i < n; i++) free(v[i]);
        n = limit;
    }
    *out = v;
    return n;
}

/*
 * Process image i of the batch. inner_threads == 0 means plain sequential
 * filter, otherwise the rows version with that many threads.
 * Returns a checksum of the output so different strategies can be compared.
 */
static unsigned long long process_one(const Batch *b, int i, int inner_threads)
{
    Image src;
    int owned = 0;
    if (b->files) {
        if (img_load(b->files[i], &src, 3)) {
            fprintf(stderr, "skip %s (load failed)\n", b->files[i]);
            return 0;
        }
        owned = 1;
    } else {
        src = b->pool[i % b->npool];
    }

    const Filter *f = b->f;
    Image gray = { 0 }, *in = &src;
    if (f->needs_gray) {
        gray = img_alloc(src.w, src.h, 1);
        rgb_to_gray(&src, &gray, inner_threads > 1);
        in = &gray;
    }

    Image out = img_alloc(in->w, in->h, in->c);
    if (inner_threads == 0) conv_seq(in, &out, f);
    else conv_omp_rows(in, &out, f, inner_threads);

    unsigned long long sum = 0;
    size_t n = (size_t)out.w * out.h * out.c;
    for (size_t p = 0; p < n; p += 7) sum += out.data[p] * (unsigned long long)(p % 251 + 1);

    if (b->savedir) {
        char path[600];
        const char *base = b->files ? strrchr(b->files[i], '/') + 1 : NULL;
        if (base) snprintf(path, sizeof(path), "%s/%s_%s.jpg", b->savedir, f->name, base);
        else snprintf(path, sizeof(path), "%s/%s_%04d.jpg", b->savedir, f->name, i);
        img_save(path, &out);
    }

    img_free(&out);
    if (gray.data) img_free(&gray);
    if (owned) img_free(&src);
    return sum;
}

static double run_batch(const Batch *b, Strategy s, int threads, unsigned long long *check)
{
    unsigned long long sum = 0;
    double t0 = wall_time();

    switch (s) {
    case S_SEQ:
        for (int i = 0; i < b->n; i++) sum += process_one(b, i, 0);
        break;

    case S_OUTER:
        /* dynamic, because jpgs from a folder can have different sizes */
        #pragma omp parallel for num_threads(threads) schedule(dynamic, 1) reduction(+:sum)
        for (int i = 0; i < b->n; i++) sum += process_one(b, i, 0);
        break;

    case S_INNER:
        omp_set_schedule(omp_sched_static, 0);
        for (int i = 0; i < b->n; i++) sum += process_one(b, i, threads);
        break;

    case S_NESTED: {
        int outer = threads >= 2 ? threads / 2 : 1;
        int inner = threads >= 2 ? 2 : 1;
        omp_set_max_active_levels(2);
        omp_set_schedule(omp_sched_static, 0);
        #pragma omp parallel for num_threads(outer) schedule(dynamic, 1) reduction(+:sum)
        for (int i = 0; i < b->n; i++) sum += process_one(b, i, inner);
        omp_set_max_active_levels(1);
        break;
    }
    }

    *check = sum;
    return wall_time() - t0;
}

static int generate_dataset(const char *dir, int n, int w, int h)
{
#ifdef _WIN32
    mkdir(dir);
#else
    mkdir(dir, 0755);
#endif
    printf("writing %d synthetic %dx%d jpgs to %s ...\n", n, w, h, dir);
    double t0 = wall_time();
    #pragma omp parallel for schedule(dynamic, 1)
    for (int i = 0; i < n; i++) {
        Image im = img_alloc(w, h, 3);
        img_synthetic(&im, 1000 + i * 7919);
        char path[600];
        snprintf(path, sizeof(path), "%s/img_%05d.jpg", dir, i);
        if (img_save(path, &im)) fprintf(stderr, "failed writing %s\n", path);
        img_free(&im);
    }
    printf("done in %.1fs\n", wall_time() - t0);
    return 0;
}

static void usage(void)
{
    printf(
        "usage: batch [options]\n"
        "  -N COUNT     number of images (default 100)\n"
        "  -n WxH       synthetic image size (default 3840x2160)\n"
        "  -d DIR       read images from a folder instead (-N limits how many)\n"
        "  -f FILTER    blur | sharpen | sobel | laplacian (default blur)\n"
        "  -k K         gaussian kernel size (default 5)\n"
        "  -S LIST      strategies: outer,inner,nested (default all three)\n"
        "  -t LIST      thread counts (default 1,2,4,8)\n"
        "  -o FILE      append results to csv\n"
        "  --save DIR   write filtered images (sequential run only)\n"
        "  --gen DIR    just generate N synthetic jpgs into DIR and exit\n");
}

int main(int argc, char **argv)
{
    int N = 100, W = 3840, H = 2160, ksize = 5;
    const char *dir = NULL, *csv = NULL, *savedir = NULL, *gendir = NULL, *fname = "blur";
    char strat_s[64] = "outer,inner,nested", threads_s[128] = "1,2,4,8";

    for (int a = 1; a < argc; a++) {
        const char *s = argv[a];
        const char *v = a + 1 < argc ? argv[a + 1] : NULL;
        if (!strcmp(s, "-h") || !strcmp(s, "--help")) { usage(); return 0; }
        else if (!v) { fprintf(stderr, "missing value for %s\n", s); return 1; }
        else if (!strcmp(s, "-N")) { N = atoi(v); a++; }
        else if (!strcmp(s, "-n")) { parse_size(v, &W, &H); a++; }
        else if (!strcmp(s, "-d")) { dir = v; a++; }
        else if (!strcmp(s, "-f")) { fname = v; a++; }
        else if (!strcmp(s, "-k")) { ksize = atoi(v); a++; }
        else if (!strcmp(s, "-S")) { strncpy(strat_s, v, 63); a++; }
        else if (!strcmp(s, "-t")) { strncpy(threads_s, v, 127); a++; }
        else if (!strcmp(s, "-o")) { csv = v; a++; }
        else if (!strcmp(s, "--save")) { savedir = v; a++; }
        else if (!strcmp(s, "--gen")) { gendir = v; a++; }
        else { fprintf(stderr, "unknown option %s\n", s); usage(); return 1; }
    }

    setvbuf(stdout, NULL, _IONBF, 0);
    if (gendir) return generate_dataset(gendir, N, W, H);

    Filter f;
    if (filter_init(&f, fname, ksize)) { fprintf(stderr, "unknown filter %s\n", fname); return 1; }

    Batch b;
    memset(&b, 0, sizeof(b));
    b.f = &f;

    if (dir) {
        b.n = list_dir(dir, &b.files, N);
        if (b.n <= 0) { fprintf(stderr, "no images found in %s\n", dir); return 1; }
        printf("batch: %d images from %s, filter %s\n", b.n, dir, f.name);
    } else {
        b.n = N;
        b.npool = N < POOL ? N : POOL;
        for (int i = 0; i < b.npool; i++) {
            b.pool[i] = img_alloc(W, H, 3);
            img_synthetic(&b.pool[i], 77 + i * 31);
        }
        printf("batch: %d synthetic images %dx%d (%.1f GB of pixels total), filter %s\n",
               N, W, H, (double)N * W * H * 3 / (1024.0 * 1024 * 1024), f.name);
    }

    char *strats[4];
    int threads[16];
    int nst = split_list(strat_s, strats, 4);
    int nt = parse_ints(threads_s, threads, 16);

    FILE *fp = NULL;
    if (csv) {
        fp = open_csv(csv, "filter,ksize,images,source,strategy,threads,time,speedup,efficiency,images_per_s,correct");
        if (!fp) return 1;
    }
    const char *source = dir ? "folder" : "memory";

    /* baseline */
    unsigned long long ref;
    b.savedir = savedir;
    double tseq = run_batch(&b, S_SEQ, 1, &ref);
    b.savedir = NULL;

    printf("\n%-7s %4s %10s %8s %7s %8s  %s\n", "strat", "thr", "time(s)", "speedup", "eff", "img/s", "check");
    printf("%-7s %4d %10.3f %8.2f %7.2f %8.2f  ref\n", "seq", 1, tseq, 1.0, 1.0, b.n / tseq);
    if (fp) fprintf(fp, "%s,%d,%d,%s,seq,1,%.5f,1,1,%.3f,1\n", f.name, f.ksize, b.n, source, tseq, b.n / tseq);

    for (int si = 0; si < nst; si++) {
        Strategy s;
        if (!strcmp(strats[si], "outer")) s = S_OUTER;
        else if (!strcmp(strats[si], "inner")) s = S_INNER;
        else if (!strcmp(strats[si], "nested")) s = S_NESTED;
        else { fprintf(stderr, "unknown strategy %s\n", strats[si]); continue; }

        for (int ti = 0; ti < nt; ti++) {
            unsigned long long chk;
            double t = run_batch(&b, s, threads[ti], &chk);
            double sp = tseq / t;
            int ok = chk == ref;
            printf("%-7s %4d %10.3f %8.2f %7.2f %8.2f  %s\n", sname[s], threads[ti], t, sp,
                   sp / threads[ti], b.n / t, ok ? "ok" : "MISMATCH");
            if (fp)
                fprintf(fp, "%s,%d,%d,%s,%s,%d,%.5f,%.4f,%.4f,%.3f,%d\n", f.name, f.ksize, b.n,
                        source, sname[s], threads[ti], t, sp, sp / threads[ti], b.n / t, ok);
        }
    }

    if (fp) fclose(fp);
    for (int i = 0; i < b.npool; i++) img_free(&b.pool[i]);
    if (b.files) {
        for (int i = 0; i < b.n; i++) free(b.files[i]);
        free(b.files);
    }
    return 0;
}
