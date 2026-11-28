#include "filters.h"

#include <math.h>
#include <stdio.h>
#include <string.h>

static void make_gaussian(float *k, int K)
{
    /* same sigma rule opencv uses when you pass sigma = 0 */
    double sigma = 0.3 * ((K - 1) * 0.5 - 1) + 0.8;
    int r = K / 2;
    double g[MAXK], sum = 0;
    for (int i = -r; i <= r; i++) {
        g[i + r] = exp(-(i * i) / (2 * sigma * sigma));
        sum += g[i + r];
    }
    for (int j = 0; j < K; j++)
        for (int i = 0; i < K; i++)
            k[j * K + i] = (float)(g[j] * g[i] / (sum * sum));
}

int filter_init(Filter *f, const char *name, int ksize)
{
    memset(f, 0, sizeof(*f));

    if (!strcmp(name, "blur") || !strcmp(name, "gaussian")) {
        if (ksize < 3) ksize = 5;
        if (ksize % 2 == 0) ksize++;
        if (ksize > MAXK) ksize = MAXK;
        f->type = F_BLUR; f->name = "blur"; f->ksize = ksize;
        make_gaussian(f->k, ksize);
    } else if (!strcmp(name, "sharpen")) {
        static const float s[9] = { 0, -1, 0,  -1, 5, -1,  0, -1, 0 };
        f->type = F_SHARPEN; f->name = "sharpen"; f->ksize = 3;
        memcpy(f->k, s, sizeof(s));
    } else if (!strcmp(name, "laplacian")) {
        static const float l[9] = { 1, 1, 1,  1, -8, 1,  1, 1, 1 };
        f->type = F_LAPLACIAN; f->name = "laplacian"; f->ksize = 3;
        f->needs_gray = 1;
        memcpy(f->k, l, sizeof(l));
    } else if (!strcmp(name, "sobel")) {
        f->type = F_SOBEL; f->name = "sobel"; f->ksize = 3;
        f->needs_gray = 1;   /* kernels are hardcoded in sobel_rect */
    } else {
        return -1;
    }
    return 0;
}

void filter_print(const Filter *f)
{
    printf("filter %s (%dx%d)%s\n", f->name, f->ksize, f->ksize,
           f->needs_gray ? " on grayscale" : "");
    if (f->type == F_SOBEL || f->ksize > 7) return;
    for (int j = 0; j < f->ksize; j++) {
        printf("  ");
        for (int i = 0; i < f->ksize; i++) printf("%8.4f", f->k[j * f->ksize + i]);
        printf("\n");
    }
}

static inline int clampi(int v, int lo, int hi)
{
    return v < lo ? lo : (v > hi ? hi : v);
}

static inline unsigned char to_u8(float v)
{
    int t = (int)floorf(v + 0.5f);
    return (unsigned char)clampi(t, 0, 255);
}

/*
 * Generic KxK convolution. C is passed as a literal (1 or 3) from the
 * wrappers below so the compiler can unroll the channel loop.
 * Interior pixels skip the border clamping, which is most of the image.
 */
static inline void conv_rect(const Image *in, Image *out, const float *k, int K,
                             int y0, int y1, int x0, int x1, int take_abs, const int C)
{
    const int W = in->w, H = in->h, r = K / 2;
    const size_t stride = (size_t)W * C;
    const unsigned char *src = in->data;

    for (int y = y0; y < y1; y++) {
        unsigned char *dst = out->data + (size_t)y * stride;
        const int row_inside = (y >= r && y < H - r);

        for (int x = x0; x < x1; x++) {
            float acc[3] = { 0.f, 0.f, 0.f };
            const float *kp = k;

            if (row_inside && x >= r && x < W - r) {
                const unsigned char *base = src + (size_t)(y - r) * stride + (size_t)(x - r) * C;
                for (int j = 0; j < K; j++) {
                    const unsigned char *p = base + (size_t)j * stride;
                    for (int i = 0; i < K; i++) {
                        float w = *kp++;
                        for (int c = 0; c < C; c++)
                            acc[c] += w * p[i * C + c];
                    }
                }
            } else {
                for (int j = 0; j < K; j++) {
                    const unsigned char *p = src + (size_t)clampi(y + j - r, 0, H - 1) * stride;
                    for (int i = 0; i < K; i++) {
                        float w = *kp++;
                        int xx = clampi(x + i - r, 0, W - 1);
                        for (int c = 0; c < C; c++)
                            acc[c] += w * p[xx * C + c];
                    }
                }
            }

            for (int c = 0; c < C; c++)
                dst[x * C + c] = to_u8(take_abs ? fabsf(acc[c]) : acc[c]);
        }
    }
}

/* sobel in integers, exact so no float rounding issues at all */
static void sobel_rect(const Image *in, Image *out, int y0, int y1, int x0, int x1)
{
    const int W = in->w, H = in->h;
    const unsigned char *s = in->data;

    for (int y = y0; y < y1; y++) {
        const unsigned char *up  = s + (size_t)(y > 0 ? y - 1 : 0) * W;
        const unsigned char *mid = s + (size_t)y * W;
        const unsigned char *dn  = s + (size_t)(y < H - 1 ? y + 1 : H - 1) * W;
        unsigned char *dst = out->data + (size_t)y * W;

        for (int x = x0; x < x1; x++) {
            int xl = x > 0 ? x - 1 : 0;
            int xr = x < W - 1 ? x + 1 : W - 1;

            int gx = (up[xr] + 2 * mid[xr] + dn[xr]) - (up[xl] + 2 * mid[xl] + dn[xl]);
            int gy = (dn[xl] + 2 * dn[x] + dn[xr]) - (up[xl] + 2 * up[x] + up[xr]);

            int m = (int)(sqrtf((float)(gx * gx + gy * gy)) + 0.5f);
            dst[x] = (unsigned char)(m > 255 ? 255 : m);
        }
    }
}

void filter_rect(const Image *in, Image *out, const Filter *f,
                 int y0, int y1, int x0, int x1)
{
    if (f->type == F_SOBEL) {
        sobel_rect(in, out, y0, y1, x0, x1);
        return;
    }
    int take_abs = (f->type == F_LAPLACIAN);
    if (in->c == 1)
        conv_rect(in, out, f->k, f->ksize, y0, y1, x0, x1, take_abs, 1);
    else
        conv_rect(in, out, f->k, f->ksize, y0, y1, x0, x1, take_abs, 3);
}
