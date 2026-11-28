#include "conv.h"

#include <omp.h>
#include <stdlib.h>
#include <string.h>

void conv_seq(const Image *in, Image *out, const Filter *f)
{
    filter_rect(in, out, f, 0, in->h, 0, in->w);
}

/* one row = one iteration. rows are long so overhead is tiny */
void conv_omp_rows(const Image *in, Image *out, const Filter *f, int threads)
{
    const int H = in->h, W = in->w;
    #pragma omp parallel for num_threads(threads) schedule(runtime)
    for (int y = 0; y < H; y++)
        filter_rect(in, out, f, y, y + 1, 0, W);
}

/*
 * Cache blocking: split the image into tw x th tiles, each thread grabs
 * whole tiles. The (th + K - 1) input rows a tile reads stay in L2 while
 * we sweep across it, instead of streaming the full image width per row.
 */
void conv_omp_tiles(const Image *in, Image *out, const Filter *f, int threads, int tw, int th)
{
    const int H = in->h, W = in->w;
    const int ntx = (W + tw - 1) / tw;
    const int nty = (H + th - 1) / th;

    #pragma omp parallel for num_threads(threads) collapse(2) schedule(runtime)
    for (int ty = 0; ty < nty; ty++) {
        for (int tx = 0; tx < ntx; tx++) {
            int y0 = ty * th, y1 = y0 + th < H ? y0 + th : H;
            int x0 = tx * tw, x1 = x0 + tw < W ? x0 + tw : W;
            filter_rect(in, out, f, y0, y1, x0, x1);
        }
    }
}

/* finest grain possible, mostly here to show why it's a bad idea */
void conv_omp_pixels(const Image *in, Image *out, const Filter *f, int threads)
{
    const int H = in->h, W = in->w;
    #pragma omp parallel for num_threads(threads) collapse(2) schedule(runtime)
    for (int y = 0; y < H; y++)
        for (int x = 0; x < W; x++)
            filter_rect(in, out, f, y, y + 1, x, x + 1);
}

void conv_run(const Image *in, Image *out, const Filter *f, const ConvOpts *o)
{
    switch (o->mode) {
    case MODE_SEQ:    conv_seq(in, out, f); break;
    case MODE_ROWS:   conv_omp_rows(in, out, f, o->threads); break;
    case MODE_TILES:  conv_omp_tiles(in, out, f, o->threads, o->tile_w, o->tile_h); break;
    case MODE_PIXELS: conv_omp_pixels(in, out, f, o->threads); break;
    }
}

const char *mode_name(ConvMode m)
{
    static const char *names[] = { "seq", "rows", "tiles", "pixels" };
    return names[m];
}

int parse_mode(const char *s, ConvMode *m)
{
    for (int i = 0; i <= MODE_PIXELS; i++)
        if (!strcmp(s, mode_name((ConvMode)i))) { *m = (ConvMode)i; return 0; }
    return -1;
}

int set_schedule(const char *s)
{
    omp_sched_t kind;
    int chunk = 0;
    const char *comma = strchr(s, ',');
    size_t n = comma ? (size_t)(comma - s) : strlen(s);

    if (!strncmp(s, "static", n) && n == 6)       kind = omp_sched_static;
    else if (!strncmp(s, "dynamic", n) && n == 7) kind = omp_sched_dynamic;
    else if (!strncmp(s, "guided", n) && n == 6)  kind = omp_sched_guided;
    else return -1;

    if (comma) chunk = atoi(comma + 1);
    omp_set_schedule(kind, chunk);   /* chunk <= 0 means default */
    return 0;
}
