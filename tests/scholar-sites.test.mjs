import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {profiles, validateSite} from '../scripts/site-config.mjs';
import {buildSiteRelease} from '../scripts/site-pages.mjs';
import {writableSectionsForSite} from '../contracts/site-sections.mjs';
import {buildWritingDefaultsCatalog, resolveWritingDefaults} from '../contracts/writing-defaults.mjs';

// Scholar sites added on 2026-12-06: id, public origin and section IDs.
const SITES = {
  'scholay-journal': ['https://journals.scholay.com', ['journals', 'submission', 'calls', 'publishing']],
  'scholay-mba': ['https://mba.scholay.com', ['programs', 'exams', 'research', 'doctoral']],
  'mbti': ['https://mbti.scholay.com', ['types', 'research', 'academia', 'careers']],
  'scholay-univ': ['https://univ.scholay.com', ['graduate-schools', 'research', 'admissions', 'degrees']],
  'scholay-med': ['https://med.scholay.com', ['popular', 'frontiers', 'guidelines', 'clinical-research']],
};
const source = {repository: 'scholay-rssd/rssd', commit: 'a'.repeat(40), files: [{path: 'contracts/writing-defaults.mjs', sha256: 'b'.repeat(64)}]};

for (const [id, [origin, sectionIds]] of Object.entries(SITES)) {
  test(`${id} publishes its four sections under ${origin} and has a writing brief for each`, async t => {
    const site = validateSite(profiles.find(profile => profile.id === id));
    assert.equal(site.origin, origin);
    assert.equal(site.themeId, 'journal');
    const sections = writableSectionsForSite(site);
    assert.deepEqual(sections.map(section => section.id), sectionIds);
    const rules = buildWritingDefaultsCatalog({source});
    const news = sections.map(section => ({
      id: 'test-' + section.id, sectionId: section.id, category: section.name,
      title: section.name + '样例', date: '2026-12-06', summary: '内部测试样稿',
      markdown: '# ' + section.name + '样例\n\n正文给出官方入口和采集日期。',
    }));
    const snapshot = {news, data: {year: [], history: []}, openSource: {items: []},
      permalinks: Object.fromEntries(news.map(article => ['news:' + article.id, '/news/' + article.id + '/']))};
    const target = await mkdtemp(join(tmpdir(), id + '-site-'));
    t.after(() => rm(target, {recursive: true, force: true}));
    const manifest = await buildSiteRelease({site, source: process.cwd(), target, job: {id: id + '-test', snapshot, snapshot_hash: 'fixture'}});
    assert.equal(manifest.counts.records, sectionIds.length);
    const page = path => readFile(join(target, path, 'index.html'), 'utf8');
    const home = await page('');
    assert.ok(home.includes(site.name));
    for (const section of sections) {
      assert.ok(home.includes('/archive/' + section.id + '/'));
      assert.ok((await page('archive/' + section.id)).includes('/news/test-' + section.id + '/'));
      const article = await page('news/test-' + section.id);
      assert.ok(article.includes(origin + '/news/test-' + section.id + '/'));
      const baseline = resolveWritingDefaults(rules, site.spaceId, section.id);
      assert.ok(baseline.skills.some(skill => skill.id === 'rssd-domain-' + id));
      assert.ok(baseline.requiredElements.length >= 3);
    }
  });
}

test('the MBTI site states the trademark disclaimer on its about page', async () => {
  const about = JSON.parse(await readFile('sites/about/mbti.json', 'utf8'));
  assert.ok(about.paragraphs.some(text => text.includes('The Myers-Briggs Company') && text.includes('没有关联')));
});

test('the medical site states that it gives no diagnosis or treatment advice', async () => {
  const about = JSON.parse(await readFile('sites/about/scholay-med.json', 'utf8'));
  assert.ok(about.paragraphs.some(text => text.includes('不构成诊断或治疗建议')));
});
