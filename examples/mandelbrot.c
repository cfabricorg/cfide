// Edit the center and span to zoom into the boundary.
#include <math.h>
#define W 512
#define H 352
#define LIMIT 120
extern void cf_present(const unsigned char *rgba, int width, int height);
static unsigned char pixels[W * H * 4];

int main(void) {
    double cx = -0.65, cy = 0.0, span = 3.2;
    for (int y = 0; y < H; y++) {
        for (int x = 0; x < W; x++) {
            double a = cx + (x - W / 2) * span / W;
            double b = cy + (y - H / 2) * span / W;
            double u = 0, v = 0;
            int n = 0;
            while (u * u + v * v <= 256 && n < LIMIT) {
                double next = u * u - v * v + a;
                v = 2 * u * v + b;
                u = next;
                n++;
            }
            // Color the exterior by how long it took to escape.
            double t = 0.0;
            if (n < LIMIT) {
                double f = n + 2 - log(log(u * u + v * v)) / log(2.0);
                t = f / (f + 12);
            }
            double s = 1 - t;
            int p = 4 * (y * W + x);
            pixels[p]     = 5 + 2300 * t * t * t * s;
            pixels[p + 1] = 9 + 3400 * t * t * s * s;
            pixels[p + 2] = 28 + 2100 * t * s * s * s;
            pixels[p + 3] = 255;
        }
    }
    cf_present(pixels, W, H);
    return 0;
}
