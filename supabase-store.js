const pageSize = 100;

function deserialize({ submitted_at, ...row }) {
  return { ...row, submittedAt: new Date(submitted_at).toISOString() };
}

export function openSupabaseStore({ url, secretKey, fetchImpl = fetch }) {
  const origin = URL.parse(url);
  if (!origin || origin.protocol !== 'https:' || origin.username || origin.password ||
      origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('SUPABASE_URL must be the HTTPS project URL, without a path or API key.');
  }
  if (!secretKey.startsWith('sb_secret_')) {
    throw new Error('Set SUPABASE_SECRET_KEY to a Supabase secret API key (sb_secret_…).');
  }
  const table = new URL('/rest/v1/weekly_check_ins', origin);

  async function request(params, options = {}) {
    const endpoint = new URL(table);
    endpoint.search = new URLSearchParams(params).toString();
    const response = await fetchImpl(endpoint, {
      ...options,
      headers: { apikey: secretKey, Accept: 'application/json', ...options.headers },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const details = await response.json().catch(() => null);
      const code = typeof details?.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(details.code) ? `, ${details.code}` : '';
      throw new Error(`Supabase Data API ${options.method ?? 'GET'} failed (HTTP ${response.status}${code}).`);
    }
    return response.json();
  }

  return {
    async save(entry) {
      const [inserted] = await request({ on_conflict: 'id' }, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Prefer: 'resolution=ignore-duplicates,return=representation',
        },
        body: JSON.stringify(entry),
      });
      if (inserted) return { entry: deserialize(inserted), created: true };

      const [existing] = await request({ id: `eq.${entry.id}` });
      if (!existing) throw new Error('The check-in could not be found after saving.');
      return { entry: deserialize(existing), created: false };
    },

    async list() {
      const entries = [];
      const params = { order: 'submitted_at.desc,id.desc', limit: String(pageSize) };
      // Follow the last row rather than using offsets, which shift as people submit new entries.
      for (;;) {
        const page = await request(params);
        if (!page.length) return entries;

        for (const row of page) entries.push(deserialize(row));
        const last = page.at(-1);
        params.or = `(submitted_at.lt.${last.submitted_at},and(submitted_at.eq.${last.submitted_at},id.lt.${last.id}))`;
      }
    },
  };
}
