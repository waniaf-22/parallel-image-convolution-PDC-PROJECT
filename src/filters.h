#ifndef FILTERS_H
#define FILTERS_H

#include "image.h"

#define MAXK 31

typedef enum { F_BLUR, F_SHARPEN, F_SOBEL, F_LAPLACIAN } FilterType;

typedef struct {
    FilterType type;
    const char *name;
    int ksize;                 /* odd */
    int needs_gray;            /* sobel/laplacian work on a single channel */
    float k[MAXK * MAXK];
} Filter;

/* name = blur | sharpen | sobel | laplacian, ksize only matters for blur */
int  filter_init(Filter *f, const char *name, int ksize);
void filter_print(const Filter *f);

/* computes out[y0..y1) x [x0..x1), borders are clamp-to-edge */
void filter_rect(const Image *in, Image *out, const Filter *f,
                 int y0, int y1, int x0, int x1);

#endif
