// @vitest-environment node
// 静态守卫：clips upsert SQL 曾出现两类回归（9E 引入、9I-part2 修复）：
// 1) VALUES 列表里的空槽 `?, , ?` → SQLite 语法错误（db.run 运行期才炸）
// 2) 模板串与参数数组之间缺逗号 → JS 把 [row.id…] 当字符串下标，SQL 永远不带参数
// better-sqlite3 是 Electron ABI，vitest（Node ABI）加载不了，故用源码级断言锁死。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = readFileSync(path.resolve(__dirname, '../../../electron/db/project-db.ts'), 'utf-8');

function extractUpsertClip(): string {
  const i = SRC.indexOf('export function upsertClip');
  expect(i).toBeGreaterThan(-1);
  const j = SRC.indexOf('\n}', i);
  return SRC.slice(i, j);
}

describe('upsertClip SQL 完整性', () => {
  const fn = extractUpsertClip();

  it('无 db.run(`…` [ 缺逗号模式（模板串后必须跟 , 或 )）', () => {
    const re = /db\.(?:run|query(?:<[^>]*>)?)\(\s*`[^`]*`\s*([^\s,)])/s;
    const m = re.exec(fn);
    expect(m, m ? `模板串后出现非法字符 '${m[1]}'（缺逗号？）` : '').toBeNull();
  });

  it('VALUES 无空槽（无连续 ??）且占位符数 = 列数', () => {
    const m = /INSERT INTO clips\s*\(([^)]*)\)\s*VALUES\s*\(([^)]*)\)/s.exec(fn);
    expect(m).not.toBeNull();
    const cols = m![1].split(',').map((s) => s.trim()).filter(Boolean);
    const slots = m![2].split(',').map((s) => s.trim());
    expect(slots).not.toContain('');
    for (const s of slots) expect(s).toBe('?');
    expect(slots.length).toBe(cols.length);
  });

  it('参数数组长度 = 列数', () => {
    const m = /INSERT INTO clips\s*\(([^)]*)\)/s.exec(fn);
    const cols = m![1].split(',').map((s) => s.trim()).filter(Boolean);
    const arrStart = fn.replace(/\r\n/g, '\n').indexOf('[\n      row.id,');
    expect(arrStart).toBeGreaterThan(-1);
    const arrEnd = fn.replace(/\r\n/g, '\n').indexOf('],\n  );', arrStart);
    const body = fn.replace(/\r\n/g, '\n').slice(arrStart + 1, arrEnd);
    // 逗号计数（数组元素 = 顶层逗号 + 1；元素内部无逗号——均为 ?? null / 简单表达式）
    const items = body.split('\n').filter((l) => l.trim().endsWith(','));
    expect(items.length).toBe(cols.length);
  });

  it('ON CONFLICT SET 覆盖全部插入列（created_at 除外）', () => {
    const m = /INSERT INTO clips\s*\(([^)]*)\)([\s\S]*?)ON CONFLICT\(id\) DO UPDATE SET([\s\S]*?)`/.exec(fn);
    expect(m).not.toBeNull();
    const cols = m![1].split(',').map((s) => s.trim()).filter(Boolean);
    const setBlock = m![3];
    for (const c of cols) {
      if (c === 'id' || c === 'created_at') continue;
      expect(setBlock.replace(/\s+/g, ' '), `ON CONFLICT 缺列 ${c}`).toContain(`${c} = excluded.${c}`);
    }
  });

  it('VALID_COLUMNS.clips 覆盖全部插入列', () => {
    const m = /INSERT INTO clips\s*\(([^)]*)\)/s.exec(fn);
    const cols = m![1].split(',').map((s) => s.trim()).filter(Boolean);
    const vc = /clips:\s*new Set\(\[(.*?)\]\)/s.exec(SRC);
    expect(vc).not.toBeNull();
    const allowed = new Set(
      [...vc![1].matchAll(/'([^']+)'/g)].map((x) => x[1]),
    );
    for (const c of cols) {
      if (c === 'id') continue;
      expect(allowed, `VALID_COLUMNS.clips 缺 ${c}（updateClip 会拒绝该列）`).toContain(c);
    }
  });
});
