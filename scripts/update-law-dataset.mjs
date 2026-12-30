#!/usr/bin/env node
/**
 * Обновляет Orlando и общие правила из публичного Protocol-Data.
 * Запуск: node scripts/update-law-dataset.mjs
 * Источник — производная копия форума; после обновления требуется сверка по первоисточнику.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = 'https://raw.githubusercontent.com/Fox-Cod/Protocol-Data/main/';
const fetchJson = async url => {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Не удалось загрузить ' + url + ' (HTTP ' + response.status + ')');
  return response.json();
};
const [manifest, orlando, rules] = await Promise.all([
  fetchJson(base + 'manifest.json'),
  fetchJson(base + 'data/orlando.json'),
  fetchJson(base + 'data/rules.json')
]);

function convert(doc, kind) {
  return {
    id: String(doc.id || ''),
    title: String(doc.title || 'Без названия'),
    slug: String(doc.id || ''),
    short: String(doc.short || ''),
    subtitle: String(doc.sub || ''),
    category: kind === 'rules' ? 'Правила проекта' : 'Законодательство',
    chapters: (doc.parts || []).flatMap(part => (part.chapters || []).map(chapter => ({
      title: String(chapter.title || ''),
      sectionTitle: String(part.title || ''),
      intro: String(chapter.intro || ''),
      articles: (chapter.articles || []).map(article => ({
        num: String(article.num ?? ''),
        title: String(article.title || 'Без названия'),
        text: (article.parts || []).map(item => (item.n ? item.n + ': ' : '') + (item.t || '')).join(String.fromCharCode(10, 10))
      }))
    })))
  };
}

const datasets = {
  codes: Object.values(orlando).map(doc => convert(doc, 'codes')),
  rules: Object.values(rules).map(doc => convert(doc, 'rules'))
};
const countArticles = items => items.reduce(
  (sum, doc) => sum + doc.chapters.reduce((inner, chapter) => inner + chapter.articles.length, 0), 0
);

const chunks = [];
let current = { codes: [], rules: [] };
for (const kind of ['codes', 'rules']) {
  for (const doc of datasets[kind]) {
    current[kind].push(doc);
    if (JSON.stringify(current).length > 220000) {
      current[kind].pop();
      if (current.codes.length || current.rules.length) chunks.push(current);
      current = { codes: [], rules: [] };
      current[kind].push(doc);
    }
  }
}
if (current.codes.length || current.rules.length) chunks.push(current);

const dataDir = path.join(root, 'data', 'laws');
await fs.mkdir(dataDir, { recursive: true });
const oldFiles = await fs.readdir(dataDir);
const shardPaths = [];
for (let i = 0; i < chunks.length; i++) {
  const name = 'chunk-' + String(i + 1).padStart(2, '0') + '.json';
  await fs.writeFile(path.join(dataDir, name), JSON.stringify(chunks[i]) + String.fromCharCode(10));
  shardPaths.push('data/laws/' + name);
}
for (const name of oldFiles) {
  if (/^chunk-\d+\.json$/.test(name) && !shardPaths.some(file => file.endsWith('/' + name))) {
    await fs.rm(path.join(dataDir, name), { force: true });
  }
}

const meta = {
  server: 'Orlando',
  updatedAt: manifest.updated,
  datasetDate: manifest.servers.orlando.date,
  rulesDate: manifest.servers.rules.date,
  source: 'Автоматически собранная копия публичных материалов форума Majestic RP из сообщества Protocol-Data.',
  primarySource: 'https://forum.majestic-rp.ru/',
  datasetUrl: 'https://github.com/Fox-Cod/Protocol-Data',
  datasetChecksums: { orlando: manifest.servers.orlando.sha, rules: manifest.servers.rules.sha },
  verified: false,
  disclaimer: 'Неофициальная производная база. Возможны ошибки парсинга, устаревшие редакции, неполные названия и нумерация. Сверяйте каждую норму с первоисточником форума.',
  coverage: {
    codes: datasets.codes.length,
    articles: countArticles(datasets.codes),
    generalRules: datasets.rules.length,
    ruleArticles: countArticles(datasets.rules),
    decrees: 0,
    missing: 'Отдельные постановления правительства, указы и индивидуальные регламенты фракций в этом наборе не представлены.'
  }
};
const index = { meta, shards: shardPaths.map(file => ({ path: file })), decrees: [] };
await fs.writeFile(path.join(root, 'data', 'laws.json'), JSON.stringify(index, null, 2) + String.fromCharCode(10));
console.log(JSON.stringify({
  date: meta.datasetDate,
  codes: meta.coverage.codes,
  articles: meta.coverage.articles,
  rules: meta.coverage.generalRules,
  ruleArticles: meta.coverage.ruleArticles,
  shards: chunks.length
}, null, 2));
