#ifndef COMMON_H
#define COMMON_H

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

/* omp_get_wtime() only has 1 ms resolution with mingw libgomp, this one is much finer */
static inline double wall_time(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec + ts.tv_nsec * 1e-9;
}

/* split "a,b,c" into at most max items. modifies s */
static inline int split_list(char *s, char **out, int max)
{
    int n = 0;
    char *tok = strtok(s, ",");
    while (tok && n < max) {
        out[n++] = tok;
        tok = strtok(NULL, ",");
    }
    return n;
}

static inline int parse_ints(const char *s, int *out, int max)
{
    char buf[256];
    char *items[64];
    strncpy(buf, s, sizeof(buf) - 1);
    buf[sizeof(buf) - 1] = 0;
    int n = split_list(buf, items, max < 64 ? max : 64);
    for (int i = 0; i < n; i++) out[i] = atoi(items[i]);
    return n;
}

/* "8000" -> 8000x8000, "3840x2160" -> 3840x2160 */
static inline int parse_size(const char *s, int *w, int *h)
{
    if (sscanf(s, "%dx%d", w, h) == 2) return 0;
    if (sscanf(s, "%d", w) == 1) { *h = *w; return 0; }
    return -1;
}

static inline int cmp_double(const void *a, const void *b)
{
    double x = *(const double *)a, y = *(const double *)b;
    return (x > y) - (x < y);
}

static inline double median(double *v, int n)
{
    qsort(v, n, sizeof(double), cmp_double);
    return n % 2 ? v[n / 2] : 0.5 * (v[n / 2 - 1] + v[n / 2]);
}

static inline FILE *open_csv(const char *path, const char *header)
{
    FILE *fp = fopen(path, "r");
    int exists = fp != NULL;
    if (fp) fclose(fp);
    fp = fopen(path, "a");
    if (!fp) { fprintf(stderr, "cant open %s\n", path); return NULL; }
    if (!exists) fprintf(fp, "%s\n", header);
    return fp;
}

#endif
