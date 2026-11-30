export function selectTasks(tasks, scope, limit, seed) {
  const source = Array.isArray(tasks) ? tasks : [];
  if (scope === 'full') return [...source];
  const count = Math.max(1, Math.min(Math.trunc(Number(limit) || 1), source.length));
  return seededShuffle(source, seed).slice(0, count);
}

function seededShuffle(values, seed) {
  const result = [...values];
  let state = (Math.trunc(Number(seed) || 0) >>> 0) || 0x6d2b79f5;
  for (let index = result.length - 1; index > 0; index--) {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    const random = ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    const target = Math.floor(random * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}
