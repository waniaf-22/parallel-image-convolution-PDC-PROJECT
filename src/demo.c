/*
 * demo - before/after pictures for the report and viva
 *
 *   demo                      uses a generated 1600x1000 test picture
 *   demo photo.jpg            uses your own photo
 *   demo photo.jpg out_dir    choose output folder (default: samples)
 *
 * For every filter it saves the result and a side by side "before | after"
 * image, and checks the parallel output against the sequential one.
 */
#include <omp.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#include "common.h"
#include "conv.h"

static Image side_by_side(const Image *a, const Image *b)
{
    const int gap = 8;
    Image s = img_alloc(a->w * 2 + gap, a->h, 3);
    memset(s.data, 255, (size_t)s.w * s.h * 3);
    for (int y = 0; y < a->h; y++) {
        for (int x = 0; x < a->w; x++) {
            for (int c = 0; c < 3; c++) {
                int ca = a->c == 1 ? 0 : c, cb = b->c == 1 ? 0 : c;
                s.data[((size_t)y * s.w + x) * 3 + c] = a->data[((size_t)y * a->w + x) * a->c + ca];
                s.data[((size_t)y * s.w + x + a->w + gap) * 3 + c] = b->data[((size_t)y * b->w + x) * b->c + cb];
            }
        }
    }
    return s;
}

int main(int argc, char **argv)
{
    const char *outdir = argc > 2 ? argv[2] : "samples";
    Image rgb;

    if (argc > 1 && strcmp(argv[1], "-")) {
        if (img_load(argv[1], &rgb, 3)) { fprintf(stderr, "could not load %s\n", argv[1]); return 1; }
    } else {
        rgb = img_alloc(1600, 1000, 3);
        img_synthetic(&rgb, 42);
    }

#ifdef _WIN32
    mkdir(outdir);
#else
    mkdir(outdir, 0755);
#endif

    Image gray = img_alloc(rgb.w, rgb.h, 1);
    rgb_to_gray(&rgb, &gray, 1);

    char path[512];
    snprintf(path, sizeof(path), "%s/original.png", outdir);
    img_save(path, &rgb);
    snprintf(path, sizeof(path), "%s/gray.png", outdir);
    img_save(path, &gray);

    printf("input %dx%d, %d threads, saving to %s/\n", rgb.w, rgb.h, omp_get_max_threads(), outdir);

    const char *names[] = { "blur", "sharpen", "sobel", "laplacian" };
    int ks[] = { 9, 3, 3, 3 };   /* bigger blur so its visible in the picture */
    int all_ok = 1;

    omp_set_schedule(omp_sched_static, 0);
    for (int i = 0; i < 4; i++) {
        Filter f;
        filter_init(&f, names[i], ks[i]);
        const Image *in = f.needs_gray ? &gray : &rgb;
        Image seq = img_alloc(in->w, in->h, in->c);
        Image par = img_alloc(in->w, in->h, in->c);

        double t0 = wall_time();
        conv_seq(in, &seq, &f);
        double t1 = wall_time();
        conv_omp_rows(in, &par, &f, omp_get_max_threads());
        double t2 = wall_time();

        size_t nd;
        int md = img_maxdiff(&seq, &par, &nd);
        if (md != 0) all_ok = 0;

        printf("  %-10s seq %7.2f ms   omp %7.2f ms   %s\n", names[i],
               (t1 - t0) * 1e3, (t2 - t1) * 1e3, md == 0 ? "match" : "DIFFERENT");

        snprintf(path, sizeof(path), "%s/%s.png", outdir, names[i]);
        img_save(path, &par);

        Image sbs = side_by_side(&rgb, &par);
        snprintf(path, sizeof(path), "%s/compare_%s.jpg", outdir, names[i]);
        img_save(path, &sbs);

        img_free(&sbs); img_free(&seq); img_free(&par);
    }

    img_free(&rgb); img_free(&gray);
    return all_ok ? 0 : 2;
}
