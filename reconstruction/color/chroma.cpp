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
