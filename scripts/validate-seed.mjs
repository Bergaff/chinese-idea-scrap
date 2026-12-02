// Валидация db/seed.sql: для каждого INSERT сверяем число значений с числом колонок.
// Запуск: node scripts/validate-seed.mjs
import fs from "fs";

const sql = fs.readFileSync("db/seed.sql", "utf8");
const re = /INSERT (?:OR IGNORE )?INTO (\w+)\s*\(([^)]*)\)\s*VALUES/gi;

function splitTop(str) {
  const parts = [];
  let d = 0, inS = false, cur = "";
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inS) {
      cur += ch;
      if (ch === "'") {
        if (str[i + 1] === "'") { cur += str[i + 1]; i++; continue; }
        inS = false;
      }
      continue;
    }
    if (ch === "'") { inS = true; cur += ch; continue; }
    if (ch === "(") { d++; cur += ch; continue; }
    if (ch === ")") { d--; cur += ch; continue; }
    if (ch === "," && d === 0) { parts.push(cur); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

let m, problems = 0, checked = 0;
while ((m = re.exec(sql))) {
  const table = m[1];
  const cols = splitTop(m[2]).length;
  // ищем конец оператора (следующая ';' вне строк)
  let i = re.lastIndex, inS = false;
  while (i < sql.length) {
    const ch = sql[i];
    if (inS) {
      if (ch === "'") {
        if (sql[i + 1] === "'") { i += 2; continue; }
        inS = false;
      }
      i++;
      continue;
    }
    if (ch === "'") { inS = true; i++; continue; }
    if (ch === ";") break;
    i++;
  }
  const rowsStr = sql.slice(re.lastIndex, i);
  // выделяем группы (...) верхнего уровня
  const groups = [];
  let d = 0, inStr = false, start = -1;
  for (let k = 0; k < rowsStr.length; k++) {
    const ch = rowsStr[k];
    if (inStr) {
      if (ch === "'") {
        if (rowsStr[k + 1] === "'") { k++; continue; }
        inStr = false;
      }
      continue;
    }
    if (ch === "'") inStr = true;
    else if (ch === "(") { if (d === 0) start = k + 1; d++; }
    else if (ch === ")") {
      d--;
      if (d === 0 && start >= 0) { groups.push(rowsStr.slice(start, k)); start = -1; }
    }
  }
  for (const g of groups) {
    checked++;
    const n = splitTop(g).length;
    if (n !== cols) {
      problems++;
      console.log(`MISMATCH ${table}: cols=${cols} vals=${n} :: ${g.slice(0, 120)}`);
    }
  }
}
console.log(`checked rows: ${checked}, problems: ${problems}`);
process.exit(problems ? 1 : 0);
