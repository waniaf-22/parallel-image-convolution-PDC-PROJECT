#ifndef CONV_H
#define CONV_H

#include "filters.h"

/* how the parallel loop is split up */
typedef enum { MODE_SEQ, MODE_ROWS, MODE_TILES, MODE_PIXELS } ConvMode;

typedef struct {
    ConvMode mode;
    int threads;
    int tile_w, tile_h;     /* only for MODE_TILES */
} ConvOpts;

/* sequential baseline, no openmp at all */
void conv_seq(const Image *in, Image *out, const Filter *f);

/* the schedule (static/dynamic/guided + chunk) is taken from omp_set_schedule() */
void conv_omp_rows(const Image *in, Image *out, const Filter *f, int threads);
void conv_omp_tiles(const Image *in, Image *out, const Filter *f, int threads, int tw, int th);
void conv_omp_pixels(const Image *in, Image *out, const Filter *f, int threads);

void conv_run(const Image *in, Image *out, const Filter *f, const ConvOpts *o);

const char *mode_name(ConvMode m);
int parse_mode(const char *s, ConvMode *m);

/* "static", "dynamic,16", "guided" ... -> omp_set_schedule */
int set_schedule(const char *s);

#endif
