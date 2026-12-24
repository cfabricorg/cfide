#include <math.h>

#define W 384
#define H 256
extern void cf_present(const unsigned char *rgba, int width, int height);
static unsigned char pixels[W * H * 4];

int main(void) {
    for (int x = 0; x < W; x++) {
        // Three silhouettes at different scales.
        int far = 147 + 20*sin(x*.035) + 10*sin(x*.08) + 4*sin(x*.23);
        int near = 175 + 21*sin(x*.021) + 6*sin(x*.13);
        int shore = 215 + 22*sin(x*.012) + 3*sin(x*.17);
        for (int y = 0; y < H; y++) {
            int r = 51 + y, g = 23 + y/2, b = 105 + y/3;
            int dx = x - 232, dy = y - 110;
            if (dx*dx + dy*dy < 58*58 && (y < 110 || y%9 < 7)) {
                r = 255; g = 255 - y/2; b = 131;
            }
            if (y >= far)   { r = 113; g = 53; b = 133; }
            if (y >= near)  { r = 54; g = 38; b = 101; }
            if (y >= shore) { r = 16; g = 18; b = 53; }
            int p = 4 * (y * W + x);
            pixels[p] = r;
            pixels[p+1] = g;
            pixels[p+2] = b;
            pixels[p+3] = 255;
        }
    }
    cf_present(pixels, W, H);
    return 0;
}
