#!/usr/bin/env node
/**
 * Импорт публичных тем форума XenForo в data/laws.json.
 * Установка: npm install playwright && npx playwright install chromium
 * Запуск: FORUM_URLS="https://forum.majestic-rp.ru/threads/..." node scripts/fetch-laws.mjs
 * Скрипт не обходит авторизацию, CAPTCHA и закрытые разделы.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const output=path.join(root,'data/laws.json');
const urls=(process.env.FORUM_URLS||'').split(',').map(x=>x.trim()).filter(Boolean);
if(!urls.length){console.error('Передайте публичные URL тем через FORUM_URLS.');process.exit(1)}
const db=JSON.parse(await fs.readFile(output,'utf8'));
const browser=await chromium.launch({headless:true});
const page=await browser.newPage({locale:'ru-RU'});
try{
 for(const url of urls){
  console.log('Импорт:',url);
  await page.goto(url,{waitUntil:'domcontentloaded',timeout:45000});
  await page.waitForTimeout(1600);
  const item=await page.evaluate(()=>({
   title:document.querySelector('h1')?.innerText?.trim()||document.title,
   text:[...document.querySelectorAll('.message-body .bbWrapper,.message-body,article.message .bbWrapper')].map(x=>x.innerText.trim()).filter(Boolean).join('\n\n'),
   canonical:document.querySelector('link[rel="canonical"]')?.href||location.href,
   date:document.querySelector('time')?.getAttribute('datetime')||'',
   author:document.querySelector('.message-name')?.innerText?.trim()||''
  }));
  if(!item.text){console.warn('Текст не найден:',url);continue}
  const record={id:'import-'+Buffer.from(item.canonical).toString('hex').slice(0,18),title:item.title,date:item.date,author:item.author,text:item.text,sourceUrl:item.canonical,reviewStatus:'needs-human-verification'};
  const old=db.decrees.findIndex(x=>x.sourceUrl===record.sourceUrl);
  if(old>=0)db.decrees[old]=record;else db.decrees.push(record);
  await new Promise(r=>setTimeout(r,1800));
 }
}finally{await browser.close()}
db.meta={...db.meta,updatedAt:new Date().toISOString(),source:'Публичные страницы форума; импорт требует ручной классификации и проверки.',verified:false};
await fs.writeFile(output,JSON.stringify(db,null,2)+'\n');
console.log('Сохранено постановлений/тем:',db.decrees.length,'— проверьте каждую запись перед публикацией.');
