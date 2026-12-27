#include "../density/vol.cpp"
// Lump the ray density into the smaller grid for modeling broad color
// structure.
extern "C" void coarse(const float *in, float *out) {
#pragma omp parallel for num_threads(9)
  for (int y = 0; y < 360; y++)
    for (int x = 0; x < 360; x++) {
      auto q = out + (y * 360 + x) * 360;
      // Average each 5 x 5 x 3 block into one coarse cell.
      for (int k = 0; k < 5; k++)
        for (int j = 0; j < 5; j++) {
          auto p = in + ((idx(5 * y + k) * 1800 + 5 * x + j) * 1080);
          for (int z = 0; z < 360; z++)
            q[z] += (p[z * 3] + p[z * 3 + 1] + p[z * 3 + 2]) / 75;
        }
    }
}
// Aggregate only where measured light can have arisen. Normalize per sightline.
extern "C" void add(System *m, float *v, float *values, float *w, float *sum,
                    float *wt, int i) {
  int n = m->n, nz = m->nz;
#pragma omp parallel for num_threads(9)
  for (int u = 0; u < n * n; u++) {
    if (w[u] <= 0.f)
      continue;
    auto &R = m->tbl[m->address[u] + i];
    int p = u * nz + R.start;
    float high = 0;
    for (int z = 0; z < R.len; z++)
      high = max(high, R.a[z] * v[p + z]);
    if (high < 1.e-10f)
      continue;
    for (int z = 0; z < R.len; z++) {
      float f = w[u] * (R.a[z] * v[p + z] / high);
      sum[p + z] += values[u] * f;
      wt[p + z] += f;
    }
  }
}
inline float interp(const unsigned char *t, int j, int i, int k, float dx,
                    float dy, float dz, int b) {
  int p = 2 * ((k * 360 + j) * 360 + i) + b;
  auto row = [&](int x) { return lerp(float(t[x]), float(t[x + 2]), dx); };
  auto plane = [&](int x) { return lerp(row(x), row(x + 720), dy); };
  return (lerp(plane(p), plane(p + 259200), dz) - 128.f) / 160.f;
}
inline int offset(float &x) {
  x = clamp(x, 0.f, 359.f);
  int i = min(int(x), 358);
  x -= i;
  return i;
}
// Full native-resolution, finite-distance, steady-light band integrals.
extern "C" void projectRGB(float *v, unsigned char *colors, float *output,
                           float D, float W) {
  int n = 1800, nz = 1080;
#pragma omp parallel for num_threads(11) schedule(dynamic, 8)
  for (int y = 0; y < n; y++)
    for (int x = 0; x < n; x++) {
      float dx = W / n, dz = W * 1.25f / nz;
      float u = (x - 899.5f) * dx, w = (y - 899.5f) * dx;
      float r2 = u * u + w * w, q = sqrt(1. + r2 / (D * D));
      const float *p = v + (idx(y) * n + x) * nz;
      double a = 0, b = 0, c = 0;
      for (int z = 0; z < nz; z++) {
        if (p[z] < 1.e-10f)
          continue;
        float Z = (z + .5f) * dz - W * .5f, f = 1. - Z / D,
              rr = Z * Z + r2 * f * f;
        float mu = (Z - r2 * f / D) / (sqrtf(rr) * q);
        float di = f * (x - 899.5f) * .2f + 179.5f,
              dj = f * (y - 899.5f) * .2f + 179.5f, dk = (z - 1) / 3.f;
        int i = offset(di), j = offset(dj), k = offset(dk);
        double j0 = p[z] * q * dz / rr;
        a += j0 * phase(mu, .56);
        b += j0 * phase(mu, .60) * expf(interp(colors, j, i, k, di, dj, dk, 0));
        c += j0 * phase(mu, .64) * expf(interp(colors, j, i, k, di, dj, dk, 1));
      }
      auto out = output + (y * n + x) * 3;
      out[0] = a;
      out[1] = b;
      out[2] = c;
    }
}
