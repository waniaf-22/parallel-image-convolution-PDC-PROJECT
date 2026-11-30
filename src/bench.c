/*
 * bench - single large image benchmark
 *
 * Builds (or loads) one big image, runs the sequential baseline for each
 * filter, then every (mode, schedule, threads) combo asked for, and prints
 * time / speedup / efficiency. Every parallel output is compared to the
 * sequential one so we know the parallel code is actually correct.
 *
 *   bench -n 20000 -f blur,sobel -m rows,tiles -s static,dynamic -t 1,2,4,8,16
 */
#include <omp.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "common.h"
#include "conv.h"

static void usage(void)
{
    printf(
        "usage: bench [options]\n"
        "  -n SIZE      synthetic image size, 20000 or 3840x2160 (default 8000)\n"
        "  -i FILE      use an image file instead of a synthetic one\n"
        "  -f LIST      filters: blur,sharpen,sobel,laplacian or all (default all)\n"
        "  -k K         gaussian kernel size, odd (default 5)\n"
        "  -m LIST      modes: rows,tiles,pixels (default rows,tiles)\n"
        "  -s LIST      schedules: static,dynamic,guided  chunk with ':' e.g dynamic:8\n"
        "  -t LIST      thread counts (default 1,2,4,8)\n"
        "  -T WxH       tile size for tiles mode (default 256x64)\n"
        "  -r N         repetitions, best one used for speedup (default 3)\n"
        "  -o FILE      append results to this csv\n"
        "  --save DIR   write the sequential output of each filter to DIR\n"
        "  --no-check   skip comparing parallel output with sequential\n");
}

typedef struct {
    const Image *in;
    Image *out;
    const Filter *f;
    ConvOpts o;
} Job;

static double run_once(Job *j)
{
    double t0 = wall_time();
    conv_run(j->in, j->out, j->f, &j->o);
    return wall_time() - t0;
}

static double time_job(Job *j, int reps, double *tmin)
{
    double t[32];
    if (reps > 32) reps = 32;
    run_once(j);   /* warm-up: lets the cpu clock ramp up and pulls data into cache */
    for (int r = 0; r < reps; r++) t[r] = run_once(j);
    double mn = t[0];
    for (int r = 1; r < reps; r++) if (t[r] < mn) mn = t[r];
    *tmin = mn;
    return median(t, reps);
}

int main(int argc, char **argv)
{
    int W = 8000, H = 8000, ksize = 5, reps = 3, check = 1;
    int tw = 256, th = 64;
    const char *infile = NULL, *csv = NULL, *savedir = NULL;
    char filters_s[128] = "all", modes_s[128] = "rows,tiles", scheds_s[256] = "static,dynamic";
    char threads_s[128] = "1,2,4,8";

    for (int a = 1; a < argc; a++) {
        const char *s = argv[a];
        const char *v = a + 1 < argc ? argv[a + 1] : NULL;
        if (!strcmp(s, "-h") || !strcmp(s, "--help")) { usage(); return 0; }
        else if (!strcmp(s, "--no-check")) check = 0;
        else if (!v) { fprintf(stderr, "missing value for %s\n", s); return 1; }
        else if (!strcmp(s, "-n")) { if (parse_size(v, &W, &H)) { usage(); return 1; } a++; }
        else if (!strcmp(s, "-i")) { infile = v; a++; }
        else if (!strcmp(s, "-f")) { strncpy(filters_s, v, 127); a++; }
        else if (!strcmp(s, "-k")) { ksize = atoi(v); a++; }
        else if (!strcmp(s, "-m")) { strncpy(modes_s, v, 127); a++; }
        else if (!strcmp(s, "-s")) { strncpy(scheds_s, v, 255); a++; }
        else if (!strcmp(s, "-t")) { strncpy(threads_s, v, 127); a++; }
        else if (!strcmp(s, "-T")) { parse_size(v, &tw, &th); a++; }
        else if (!strcmp(s, "-r")) { reps = atoi(v); if (reps < 1) reps = 1; a++; }
        else if (!strcmp(s, "-o")) { csv = v; a++; }
        else if (!strcmp(s, "--save")) { savedir = v; a++; }
        else { fprintf(stderr, "unknown option %s\n", s); usage(); return 1; }
    }
    setvbuf(stdout, NULL, _IONBF, 0);   /* so progress shows up when piped to a log */
    if (!strcmp(filters_s, "all")) strcpy(filters_s, "blur,sharpen,sobel,laplacian");

    char *filters[8], *modes[8], *scheds[16];
    int threads[16];
    int nf = split_list(filters_s, filters, 8);
    int nm = split_list(modes_s, modes, 8);
    int ns = split_list(scheds_s, scheds, 16);
    int nt = parse_ints(threads_s, threads, 16);

    /* input image */
    Image rgb;
    double t0 = wall_time();
    if (infile) {
        if (img_load(infile, &rgb, 3)) { fprintf(stderr, "could not load %s\n", infile); return 1; }
    } else {
        rgb = img_alloc(W, H, 3);
        img_synthetic(&rgb, 1234);
    }
    W = rgb.w; H = rgb.h;
    Image gray = img_alloc(W, H, 1);
    rgb_to_gray(&rgb, &gray, 1);

    printf("image %dx%d (%.1f Mpixels, %.0f MB rgb), prepared in %.2fs\n",
           W, H, (double)W * H / 1e6, (double)W * H * 3 / (1024 * 1024), wall_time() - t0);
    printf("cores reported by openmp: %d, repetitions: %d\n\n", omp_get_num_procs(), reps);

    /* the reference copy is only needed for checking, and at 20000x20000
       it's another 1.2 GB, so skip it with --no-check */
    Image out = img_alloc(W, H, 3);
    Image refbuf = { 0 };
    if (check) refbuf = img_alloc(W, H, 3);
    Image *ref = check ? &refbuf : &out;
    memset(ref->data, 0, (size_t)W * H * 3);   /* touch pages before timing */
    memset(out.data, 0, (size_t)W * H * 3);

    FILE *fp = NULL;
    if (csv) {
        fp = open_csv(csv, "filter,ksize,width,height,mode,schedule,threads,tile,"
                           "time_median,time_min,speedup,efficiency,mpix_per_s,correct");
        if (!fp) return 1;
    }

    for (int fi = 0; fi < nf; fi++) {
        Filter f;
        if (filter_init(&f, filters[fi], ksize)) {
            fprintf(stderr, "unknown filter '%s'\n", filters[fi]);
            continue;
        }
        const Image *in = f.needs_gray ? &gray : &rgb;
        ref->c = out.c = in->c;

        Job job = { in, ref, &f, { MODE_SEQ, 1, tw, th } };
        /* laptops are noisy (turbo, background apps), so speedup uses the
           best of the repetitions; the median is still saved in the csv */
        double tmed, tseq;
        tmed = time_job(&job, reps, &tseq);
        double mpix = (double)W * H / 1e6;

        printf("== %s %dx%d ==\n", f.name, f.ksize, f.ksize);
        printf("%-7s %-11s %4s %10s %8s %7s %9s  %s\n",
               "mode", "schedule", "thr", "time(s)", "speedup", "eff", "Mpix/s", "check");
        printf("%-7s %-11s %4d %10.4f %8.2f %7.2f %9.1f  ref\n",
               "seq", "-", 1, tseq, 1.0, 1.0, mpix / tseq);
        if (fp)
            fprintf(fp, "%s,%d,%d,%d,seq,-,1,-,%.6f,%.6f,1,1,%.2f,1\n",
                    f.name, f.ksize, W, H, tmed, tseq, mpix / tseq);

        if (savedir) {
            char path[512];
            snprintf(path, sizeof(path), "%s/%s.png", savedir, f.name);
            if (img_save(path, ref)) fprintf(stderr, "failed to save %s\n", path);
        }

        for (int mi = 0; mi < nm; mi++) {
            ConvMode mode;
            if (parse_mode(modes[mi], &mode) || mode == MODE_SEQ) continue;

            for (int si = 0; si < ns; si++) {
                char sched[32];
                strncpy(sched, scheds[si], 31); sched[31] = 0;
                for (char *c = sched; *c; c++) if (*c == ':') *c = ',';
                if (set_schedule(sched)) { fprintf(stderr, "bad schedule %s\n", scheds[si]); continue; }
                for (char *c = sched; *c; c++) if (*c == ',') *c = ':';

                for (int ti = 0; ti < nt; ti++) {
                    Job pj = { in, &out, &f, { mode, threads[ti], tw, th } };
                    double tp, tpmed = time_job(&pj, reps, &tp);
                    double sp = tseq / tp, eff = sp / threads[ti];

                    int ok = -1;   /* -1 in the csv means "not checked" */
                    const char *msg = "-";
                    if (check) {
                        size_t nd;
                        int md = img_maxdiff(ref, &out, &nd);
                        ok = (md == 0);
                        msg = ok ? "ok" : "MISMATCH";
                        if (!ok) fprintf(stderr, "  %zu pixels differ (max %d)\n", nd, md);
                    }

                    char tile[32] = "-";
                    if (mode == MODE_TILES) snprintf(tile, sizeof(tile), "%dx%d", tw, th);

                    printf("%-7s %-11s %4d %10.4f %8.2f %7.2f %9.1f  %s\n",
                           mode_name(mode), sched, threads[ti], tp, sp, eff, mpix / tp, msg);
                    if (fp)
                        fprintf(fp, "%s,%d,%d,%d,%s,%s,%d,%s,%.6f,%.6f,%.4f,%.4f,%.2f,%d\n",
                                f.name, f.ksize, W, H, mode_name(mode), sched, threads[ti],
                                tile, tpmed, tp, sp, eff, mpix / tp, ok);
                }
            }
        }
        printf("\n");
        if (fp) fflush(fp);
    }

    if (fp) fclose(fp);
    img_free(&rgb); img_free(&gray); if (check) img_free(&refbuf);
    img_free(&out);
    return 0;
}
