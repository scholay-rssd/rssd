import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {profiles, validateSite} from '../scripts/site-config.mjs';
import {buildSiteRelease} from '../scripts/site-pages.mjs';
import {writableSectionsForSite} from '../contracts/site-sections.mjs';
import {buildWritingDefaultsCatalog, resolveWritingDefaults} from '../contracts/writing-defaults.mjs';

test('Scholay Help publishes its seven sections under its own origin and supplies a writing brief for each', async t => {
  const site = validateSite(profiles.find(profile => profile.id === 'scholay-help'));
  assert.equal(site.origin, 'https://help.scholay.com');
  const sections = writableSectionsForSite(site);
  assert.deepEqual(sections.map(({id}) => id), ['account', 'library', 'writing', 'assistant', 'demos', 'methods', 'updates']);
  assert.equal(site.themeId, 'docs');
  const source = {repository:'scholay-rssd/rssd', commit:'a'.repeat(40), files:[{path:'contracts/writing-defaults.mjs', sha256:'b'.repeat(64)}]};
  const rules = buildWritingDefaultsCatalog({source});
  const news = sections.map(section => ({
    id:'test-' + section.id, sectionId:section.id, category:section.name,
    title:section.name + '样例', date:'2026-12-02', summary:'内部测试样稿',
    markdown:'# ' + section.name + '样例\n\n核对最后一步的结果。'
  }));
  const snapshot = {news, data:{year:[],history:[]}, openSource:{items:[]},
    permalinks:Object.fromEntries(news.map(article => ['news:' + article.id, '/news/' + article.id + '/']))};
  const target = await mkdtemp(join(tmpdir(), 'scholay-help-site-'));
  t.after(() => rm(target, {recursive:true, force:true}));
  const manifest = await buildSiteRelease({site, source:process.cwd(), target, job:{id:'help-test', snapshot, snapshot_hash:'fixture'}});
  assert.equal(manifest.counts.records, sections.length);
  const page = path => readFile(join(target, path, 'index.html'), 'utf8');
  const home = await page('');
  assert.ok(home.includes('Scholay 帮助中心'));
  // The published Help presentation ships with the engine: Scholay wordmark, site name as the heading, one block per section.
  assert.ok(home.includes('/presentation/style.css?v='));
  assert.ok(home.includes('href="https://www.scholay.com/"'));
  assert.match(home, /<h1[^>]*>Scholay 帮助中心<\/h1>/);
  assert.equal(home.match(/class="[^"]*\bhelp-group\b/g)?.length, sections.length);
  for (const section of sections) {
    const sectionPath = 'archive/' + section.id;
    assert.ok(home.includes('/' + sectionPath + '/'));
    assert.ok((await page(sectionPath)).includes('/news/test-' + section.id + '/'));
    const article = await page('news/test-' + section.id);
    assert.ok(article.includes(site.origin + '/news/test-' + section.id + '/'));
    assert.ok(article.includes('核对最后一步的结果'));
    const baseline = resolveWritingDefaults(rules, site.spaceId, section.id);
    assert.ok(baseline.skills.some(skill => skill.id === 'rssd-domain-scholay-help'));
    assert.ok(baseline.requiredElements.length >= 3);
  }
});
