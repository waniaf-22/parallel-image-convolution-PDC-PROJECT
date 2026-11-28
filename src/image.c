#include "image.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <omp.h>

#define STB_IMAGE_IMPLEMENTATION
#include "../third_party/stb_image.h"
#define STB_IMAGE_WRITE_IMPLEMENTATION
#include "../third_party/stb_image_write.h"

Image img_alloc(int w, int h, int c)
{
    Image im;
    im.w = w; im.h = h; im.c = c;
    im.data = (unsigned char *)malloc((size_t)w * h * c);
    if (!im.data) {
        fprintf(stderr, "out of memory allocating %dx%dx%d image (%.1f MB)\n",
                w, h, c, (double)w * h * c / (1024.0 * 1024.0));
        exit(1);
    }
    return im;
}

void img_free(Image *im)
{
    free(im->data);
    im->data = NULL;
    im->w = im->h = im->c = 0;
}

int img_load(const char *path, Image *im, int want_c)
{
    int w, h, n;
    unsigned char *p = stbi_load(path, &w, &h, &n, want_c);
    if (!p) return -1;
    im->w = w; im->h = h; im->c = want_c ? want_c : n;
    im->data = p;   /* stbi uses malloc so img_free works */
    return 0;
}

static int ends_with(const char *s, const char *suf)
{
    size_t a = strlen(s), b = strlen(suf);
    if (b > a) return 0;
    for (size_t i = 0; i < b; i++) {
        char x = s[a - b + i], y = suf[i];
        if (x >= 'A' && x <= 'Z') x += 32;
        if (x != y) return 0;
    }
    return 1;
}

int img_save(const char *path, const Image *im)
{
    int ok;
    if (ends_with(path, ".jpg") || ends_with(path, ".jpeg"))
        ok = stbi_write_jpg(path, im->w, im->h, im->c, im->data, 92);
    else if (ends_with(path, ".bmp"))
        ok = stbi_write_bmp(path, im->w, im->h, im->c, im->data);
    else
        ok = stbi_write_png(path, im->w, im->h, im->c, im->data, im->w * im->c);
    return ok ? 0 : -1;
}

/* cheap integer hash (from the "lowbias32" family) */
static unsigned hash32(unsigned x)
{
    x ^= x >> 16; x *= 0x7feb352dU;
    x ^= x >> 15; x *= 0x846ca68bU;
    x ^= x >> 16;
    return x;
}

static unsigned char clamp_u8(int v)
{
    return (unsigned char)(v < 0 ? 0 : (v > 255 ? 255 : v));
}

/*
 * Background gradient + one disc per 256x256 cell + stripes in some cells + noise.
 * Gives the filters something to actually do (edges, flat areas, texture).
 */
void img_synthetic(Image *im, unsigned seed)
{
    const int CELL = 256;
    const int W = im->w, H = im->h, C = im->c;

    #pragma omp parallel for schedule(static)
    for (int y = 0; y < H; y++) {
        unsigned char *row = im->data + (size_t)y * W * C;
        int cy = y / CELL;
        for (int x = 0; x < W; x++) {
            int cx = x / CELL;
            unsigned hc = hash32((unsigned)(cx * 73856093) ^ (unsigned)(cy * 19349663) ^ seed);

            int r = (x * 200) / W + 30;
            int g = (y * 200) / H + 30;
            int b = 120;

            int dx = x - (cx * CELL + CELL / 2);
            int dy = y - (cy * CELL + CELL / 2);
            int rad = 40 + (int)(hc % 80);
            if (dx * dx + dy * dy < rad * rad) {
                r = (hc >> 8) & 255;
                g = (hc >> 16) & 255;
                b = (hc >> 24) & 255;
            } else if ((hc & 7) == 0 && (((x + y) / 12) & 1)) {
                r = g = b = 235;
            }

            int nz = (int)(hash32((unsigned)(y * W + x) ^ seed) & 15) - 8;
            if (C == 1) {
                row[x] = clamp_u8((r * 77 + g * 150 + b * 29) / 256 + nz);
            } else {
                row[3 * x + 0] = clamp_u8(r + nz);
                row[3 * x + 1] = clamp_u8(g + nz);
                row[3 * x + 2] = clamp_u8(b + nz);
            }
        }
    }
}

void rgb_to_gray(const Image *src, Image *dst, int parallel)
{
    const long long n = (long long)src->w * src->h;
    const unsigned char *s = src->data;
    unsigned char *d = dst->data;

    if (src->c == 1) {
        memcpy(d, s, (size_t)n);
        return;
    }
    /* integer luma, same result seq or parallel */
    #pragma omp parallel for schedule(static) if(parallel)
    for (long long i = 0; i < n; i++)
        d[i] = (unsigned char)((s[3 * i] * 77 + s[3 * i + 1] * 150 + s[3 * i + 2] * 29) >> 8);
}

int img_maxdiff(const Image *a, const Image *b, size_t *ndiff)
{
    if (a->w != b->w || a->h != b->h || a->c != b->c) return -1;
    size_t n = (size_t)a->w * a->h * a->c, cnt = 0;
    int mx = 0;
    for (size_t i = 0; i < n; i++) {
        int d = abs((int)a->data[i] - (int)b->data[i]);
        if (d) { cnt++; if (d > mx) mx = d; }
    }
    if (ndiff) *ndiff = cnt;
    return mx;
}
