#ifndef IMAGE_H
#define IMAGE_H

#include <stddef.h>

/* interleaved 8-bit image, c = 1 (gray) or 3 (rgb) */
typedef struct {
    int w, h, c;
    unsigned char *data;
} Image;

Image img_alloc(int w, int h, int c);
void  img_free(Image *im);

int   img_load(const char *path, Image *im, int want_c);   /* 0 on success */
int   img_save(const char *path, const Image *im);         /* png/jpg/bmp by extension */

/* deterministic test picture so we dont need a 1GB file on disk */
void  img_synthetic(Image *im, unsigned seed);

void  rgb_to_gray(const Image *src, Image *dst, int parallel);

/* returns max abs difference, -1 if sizes differ */
int   img_maxdiff(const Image *a, const Image *b, size_t *ndiff);

#endif
