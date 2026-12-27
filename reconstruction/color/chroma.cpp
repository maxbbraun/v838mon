#include "../density/vol.cpp"

// Average the native ray density into a zero-initialized color grid.
extern "C" void coarse(const float *in, float *out) {
#pragma omp parallel for num_threads(9)
  for (int y = 0; y < 360; y++)
    for (int x = 0; x < 360; x++) {
      auto q = out + (y * 360 + x) * 360;
      // Each coarse cell contains 5 x 5 rays and three depth samples per ray.
      for (int k = 0; k < 5; k++)
        for (int j = 0; j < 5; j++) {
          auto p = in + ((idx(5 * y + k) * 1800 + 5 * x + j) * 1080);
          for (int z = 0; z < 360; z++)
            q[z] += (p[z * 3] + p[z * 3 + 1] + p[z * 3 + 2]) / 75;
        }
    }
}

// Weight each residual by the predicted signal at that depth divided by
// the peak signal along the same ray. Accumulate values and weights separately.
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

// Trilinear interpolation of one channel in a Cartesian [z, y, x] grid.
template <int channels>
inline float interp(const unsigned char *t, int j, int i, int k, float dx,
                    float dy, float dz) {
  int p = channels * ((k * 360 + j) * 360 + i);
  auto row = [&](int x) { return lerp(float(t[x]), float(t[x + channels]), dx); };
  auto plane = [&](int x) { return lerp(row(x), row(x + 360 * channels), dy); };
  return lerp(plane(p), plane(p + 360 * 360 * channels), dz);
}

// Return the lower cell index and replace the coordinate with its fractional offset.
inline int offset(float &x) {
  x = clamp(x, 0.f, 359.f);
  int i = min(int(x), 358);
  x -= i;
  return i;
}

// Integrate steady scattered light along each telescope ray at full resolution.
extern "C" void projectRGB(const float *v, const unsigned char *colors,
                           const unsigned char *support, float *output,
                           float *sampled, float D, float W) {
  int n = 1800, nz = 1080;
#pragma omp parallel for num_threads(11) schedule(dynamic, 8)
  for (int y = 0; y < n; y++)
    for (int x = 0; x < n; x++) {
      float dx = W / n, dz = W * 1.25f / nz;
      float u = (x - 899.5f) * dx, w = (y - 899.5f) * dx;
      // The ray is oblique to the z axis. A depth increment dz spans q * dz on the ray.
      float r2 = u * u + w * w, q = sqrt(1. + r2 / (D * D));
      const float *p = v + (idx(y) * n + x) * nz;
      double a = 0, b = 0, c = 0;
      double sa = 0, sb = 0, sc = 0;
      for (int z = 0; z < nz; z++) {
        if (p[z] < 1.e-10f)
          continue;
        float Z = (z + .5f) * dz - W * .5f, f = 1. - Z / D,
              rr = Z * Z + r2 * f * f;
        // mu is the cosine between the incident and outgoing light directions.
        float mu = (Z - r2 * f / D) / (sqrtf(rr) * q);
        // Account for perspective before sampling both Cartesian grids.
        float di = f * (x - 899.5f) * .2f + 179.5f,
              dj = f * (y - 899.5f) * .2f + 179.5f, dk = (z - 1) / 3.f;
        int i = offset(di), j = offset(dj), k = offset(dk);
        double j0 = p[z] * q * dz / rr;
        auto correction = [&](int band) {
          float code = interp<2>(colors + band, j, i, k, di, dj, dk);
          return expf((code - 128.f) / 160.f);
        };
        double red = j0 * phase(mu, .56);
        double green = j0 * phase(mu, .60) * correction(0);
        double blue = j0 * phase(mu, .64) * correction(1);
        a += red;
        b += green;
        c += blue;
        // Apply the viewer's sampling weight before integrating over depth.
        float s = interp<1>(support, j, i, k, di, dj, dk);
        float weight = min(1.f, 2.3f * s / 255.f);
        sa += red * weight;
        sb += green * weight;
        sc += blue * weight;
      }
      auto out = output + (y * n + x) * 3;
      out[0] = a;
      out[1] = b;
      out[2] = c;
      auto masked = sampled + (y * n + x) * 3;
      masked[0] = sa;
      masked[1] = sb;
      masked[2] = sc;
    }
}
