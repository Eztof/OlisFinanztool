const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
function err(msg, status = 400) { return json({ error: msg }, status); }

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');
    const method = request.method;
    if (method === 'OPTIONS') return new Response(null, { headers: CORS });
    const DB = env.DB;

    // ── TRANSACTIONS ──────────────────────────────────────────────────────
    if (path === '/api/transactions' && method === 'GET') {
      const month = url.searchParams.get('month');
      const catId = url.searchParams.get('category_id');
      const uncat = url.searchParams.get('uncategorized');
      let q = `SELECT t.*, c.name as cat_name, c.color as cat_color, c.icon as cat_icon
               FROM transactions t LEFT JOIN categories c ON t.category_id = c.id`;
      const where = []; const binds = [];
      if (month) { where.push("strftime('%Y-%m', t.date) = ?"); binds.push(month); }
      if (catId) { where.push('t.category_id = ?'); binds.push(catId); }
      if (uncat === '1') { where.push('t.category_id IS NULL'); }
      if (where.length) q += ' WHERE ' + where.join(' AND ');
      q += ' ORDER BY t.date DESC, t.id DESC';
      const { results } = await DB.prepare(q).bind(...binds).all();
      return json(results);
    }

    if (path === '/api/transactions' && method === 'POST') {
      const b = await request.json();
      if (!b.date || !b.description || b.amount === undefined) return err('date, description, amount required');
      const r = await DB.prepare(
        `INSERT INTO transactions (date,description,amount,category_id,is_fixed,note,import_hash) VALUES (?,?,?,?,?,?,?)`
      ).bind(b.date, b.description, b.amount, b.category_id ?? null, b.is_fixed ? 1 : 0, b.note ?? null, b.import_hash ?? null).run();
      return json({ id: r.meta.last_row_id, ...b });
    }

    if (path === '/api/transactions/bulk' && method === 'POST') {
      const body = await request.json();
      const rows = body.transactions || [];
      let inserted = 0, skipped = 0;
      for (const b of rows) {
        if (b.import_hash) {
          const exists = await DB.prepare('SELECT id FROM transactions WHERE import_hash = ?').bind(b.import_hash).first();
          if (exists) { skipped++; continue; }
        }
        await DB.prepare(
          `INSERT INTO transactions (date,description,amount,category_id,is_fixed,note,import_hash) VALUES (?,?,?,?,?,?,?)`
        ).bind(b.date, b.description, b.amount, b.category_id ?? null, b.is_fixed ? 1 : 0, b.note ?? null, b.import_hash ?? null).run();
        inserted++;
      }
      return json({ inserted, skipped });
    }

    const txMatch = path.match(/^\/api\/transactions\/(\d+)$/);
    if (txMatch) {
      const id = txMatch[1];
      if (method === 'PATCH') {
        const b = await request.json();
        const fields = [], vals = [];
        if (b.category_id !== undefined) { fields.push('category_id = ?'); vals.push(b.category_id); }
        if (b.is_fixed    !== undefined) { fields.push('is_fixed = ?');    vals.push(b.is_fixed ? 1 : 0); }
        if (b.note        !== undefined) { fields.push('note = ?');         vals.push(b.note); }
        if (b.description !== undefined) { fields.push('description = ?'); vals.push(b.description); }
        if (!fields.length) return err('nothing to update');
        vals.push(id);
        await DB.prepare(`UPDATE transactions SET ${fields.join(', ')} WHERE id = ?`).bind(...vals).run();
        const updated = await DB.prepare(
          `SELECT t.*, c.name as cat_name, c.color as cat_color, c.icon as cat_icon
           FROM transactions t LEFT JOIN categories c ON t.category_id=c.id WHERE t.id=?`
        ).bind(id).first();
        return json(updated);
      }
      if (method === 'DELETE') {
        await DB.prepare('DELETE FROM transactions WHERE id = ?').bind(id).run();
        return json({ ok: true });
      }
    }

    if (path === '/api/transactions/bulk-patch' && method === 'POST') {
      const b = await request.json();
      const ids = b.ids || []; const patch = b.patch || {};
      const fields = [], vals = [];
      if (patch.category_id !== undefined) { fields.push('category_id = ?'); vals.push(patch.category_id); }
      if (patch.is_fixed    !== undefined) { fields.push('is_fixed = ?');    vals.push(patch.is_fixed ? 1 : 0); }
      if (!fields.length || !ids.length) return err('nothing to update');
      const placeholders = ids.map(() => '?').join(',');
      await DB.prepare(`UPDATE transactions SET ${fields.join(', ')} WHERE id IN (${placeholders})`).bind(...vals, ...ids).run();
      return json({ updated: ids.length });
    }

    // ── CATEGORIES ────────────────────────────────────────────────────────
    if (path === '/api/categories' && method === 'GET') {
      const { results } = await DB.prepare('SELECT * FROM categories ORDER BY sort_order, id').all();
      return json(results);
    }
    if (path === '/api/categories' && method === 'POST') {
      const b = await request.json();
      if (!b.name) return err('name required');
      const r = await DB.prepare(
        `INSERT INTO categories (name,color,icon,type,budget,sort_order) VALUES (?,?,?,?,?,?)`
      ).bind(b.name, b.color || '#6366f1', b.icon || '📁', b.type || 'expense', b.budget ?? null, b.sort_order ?? 99).run();
      return json({ id: r.meta.last_row_id, ...b });
    }
    const catMatch = path.match(/^\/api\/categories\/(\d+)$/);
    if (catMatch) {
      const id = catMatch[1];
      if (method === 'PATCH') {
        const b = await request.json();
        const fields = [], vals = [];
        if (b.name   !== undefined) { fields.push('name=?');   vals.push(b.name); }
        if (b.color  !== undefined) { fields.push('color=?');  vals.push(b.color); }
        if (b.icon   !== undefined) { fields.push('icon=?');   vals.push(b.icon); }
        if (b.budget !== undefined) { fields.push('budget=?'); vals.push(b.budget); }
        if (!fields.length) return err('nothing');
        vals.push(id);
        await DB.prepare(`UPDATE categories SET ${fields.join(',')} WHERE id=?`).bind(...vals).run();
        return json({ ok: true });
      }
      if (method === 'DELETE') {
        await DB.prepare('UPDATE transactions SET category_id=NULL WHERE category_id=?').bind(id).run();
        await DB.prepare('DELETE FROM categories WHERE id=?').bind(id).run();
        return json({ ok: true });
      }
    }

    // ── STATS ─────────────────────────────────────────────────────────────
    if (path === '/api/stats' && method === 'GET') {
      const month = url.searchParams.get('month');
      const mc = month ? `AND strftime('%Y-%m', date) = '${month}'` : '';
      const [income, expense, fixed, byCat] = await Promise.all([
        DB.prepare(`SELECT COALESCE(SUM(amount),0) as v FROM transactions WHERE amount > 0 ${mc}`).first(),
        DB.prepare(`SELECT COALESCE(SUM(ABS(amount)),0) as v FROM transactions WHERE amount < 0 ${mc}`).first(),
        DB.prepare(`SELECT COALESCE(SUM(ABS(amount)),0) as v FROM transactions WHERE is_fixed=1 AND amount < 0 ${mc}`).first(),
        DB.prepare(`SELECT c.id, c.name, c.color, c.icon, c.budget,
            COALESCE(SUM(ABS(t.amount)),0) as total, COUNT(t.id) as count
          FROM categories c LEFT JOIN transactions t ON t.category_id=c.id AND t.amount<0 ${mc}
          WHERE c.type='expense' GROUP BY c.id ORDER BY total DESC`).all(),
      ]);
      const inc = income?.v || 0, exp = expense?.v || 0, fix = fixed?.v || 0;
      return json({
        income: inc, expense: exp, fixed: fix,
        balance: inc - exp,
        savings_rate: inc > 0 ? ((inc - exp) / inc * 100) : 0,
        by_category: byCat.results,
      });
    }

    if (path === '/api/stats/monthly' && method === 'GET') {
      const { results } = await DB.prepare(`
        SELECT strftime('%Y-%m', date) as month,
          COALESCE(SUM(CASE WHEN amount>0 THEN amount ELSE 0 END),0) as income,
          COALESCE(SUM(CASE WHEN amount<0 THEN ABS(amount) ELSE 0 END),0) as expense
        FROM transactions
        GROUP BY month ORDER BY month DESC LIMIT 18`).all();
      return json(results.reverse());
    }

    // ── SETTINGS ──────────────────────────────────────────────────────────
    if (path === '/api/settings' && method === 'GET') {
      const { results } = await DB.prepare('SELECT key,value FROM settings').all();
      return json(Object.fromEntries(results.map(r => [r.key, r.value])));
    }
    if (path === '/api/settings' && method === 'POST') {
      const b = await request.json();
      for (const [k, v] of Object.entries(b)) {
        await DB.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').bind(k, String(v)).run();
      }
      return json({ ok: true });
    }

    return err('not found', 404);
  }
};
