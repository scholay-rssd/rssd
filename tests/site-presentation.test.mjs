import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {digest} from '../admin/model.mjs';
import {profiles} from '../scripts/site-config.mjs';
import {buildSiteRelease} from '../web/engine/render-site.mjs';
import {attachSitePresentation} from '../web/engine/site-presentation.mjs';
import {byteHash} from '../web/engine/theme-homepage.mjs';

const site = profiles.find(s => s.id === 'scholay-help');
const sitePack = {
  version:1, siteId:site.id, revision:'a'.repeat(40), stylesheet:'theme.css', favicon:'mark.svg',
  assets:{'theme.css':byteHash('main{}'), 'mark.svg':byteHash('<svg/>')},
  templates:{
    header:'<header data-design="pack"><a href="{{homeUrl}}">{{siteName}}</a><nav>{{navigation}}</nav>{{language}}</header>',
    footer:'<footer>{{footerLinks}}</footer>',
    hub:'<section><h1>{{title}}</h1><p>{{lead}}</p></section><main id="main">{{content}}</main>',
    article:'<nav>{{breadcrumbs}}</nav><h1>{{title}}</h1><p>{{lead}}</p><time>{{meta}}</time><main id="main"><article>{{content}}</article><aside>{{toc}}</aside></main>',
    group:'<section><h2><a href="{{sectionUrl}}">{{sectionName}}</a></h2><div>{{cards}}</div></section>',
    card:'<a class="resource-card" href="{{url}}"><strong>{{title}}</strong><p>{{summary}}</p></a>',
  },
};

test('a site-owned pack wraps the normal release, its two locales and archives without changing content or export routes', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'presentation-test-'));
  t.after(() => rm(temp, {recursive:true, force:true}));
  const source = join(temp, 'source'), target = join(temp, 'target'), pack = join(source, 'sites/presentations', site.id);
  await mkdir(join(pack, 'assets'), {recursive:true});
  await symlink(resolve('web'), join(source, 'web'));
  for (const name of await readdir('sites')) {
    if (!name.startsWith('.') && name !== 'presentations') await symlink(resolve('sites', name), join(source, 'sites', name));
  }
  const manifestFile = join(pack, 'presentation.json');
  await writeFile(manifestFile, JSON.stringify(sitePack));
  await writeFile(join(pack, 'assets/theme.css'), 'main{}');
  await writeFile(join(pack, 'assets/mark.svg'), '<svg/>');
  const news = [
    {id:'first', sectionId:'tutorials', category:'功能教程', title:'校验 <标题> & 步骤', summary:'内容摘要', markdown:'## 核对\n\n正文第一行。', date:'2026-12-02'},
    {id:'independent', locale:'en', translationSourceStatus:'independent', category:'Feature guides', title:'English guide', summary:'An English introduction.', markdown:'## Start\n\nAn independent edition.', date:'2026-12-01'},
  ];
  const snapshot = {news, data:{year:[], history:[]}, openSource:{items:[]}, permalinks:{'news:first':'/news/first/', 'news:independent':'/en/news/independent/'}};
  const manifest = await buildSiteRelease({source, target, site, job:{id:'pack-test', snapshot, snapshot_hash:'fixture'}});
  const page = path => readFile(join(target, path, 'index.html'), 'utf8');
  assert.equal(manifest.byteHashes['presentation/theme.css'], sitePack.assets['theme.css']);
  assert.deepEqual(JSON.parse(await readFile(join(target, 'release.json'))).presentation, manifest.presentation);
  for (const route of ['', 'archive/tutorials', 'news/first', 'en', 'en/news/independent']) {
    const html = await page(route);
    assert.match(html, /data-design="pack"/);
    assert.equal(html.match(/<script data-site-analytics\b/g)?.length, 1);
    assert.match(html, /class="site-language-control"/);
    assert.match(html, /href="\/presentation\/theme.css\?v=/);
    assert.equal(html.match(/<h1[\s>]/g)?.length, 1);
    assert.equal(manifest.hashes[route ? route+'/index.html' : 'index.html'], digest(html));
  }
  const home = await page(''), article = await page('news/first'), listing = await page('archive/tutorials');
  assert.match(home, /校验 &lt;标题&gt; &amp; 步骤/);
  assert.match(home, /任务演示/);
  assert.match(article, /href="#核对"/);
  assert.match(article, /<h2 id="核对">核对<\/h2>/);
  assert.match(article, /正文第一行。/);
  assert.match(article, /<article class="rssd-article" data-article-template=/);
  assert.match(article, /class="rssd-share"/);
  assert.match(article, /https:\/\/help.scholay.com\/news\/first\//);
  assert.match(listing, /id="feed-search-form"/);
  const nav = html => html.match(/<nav>(.*?)<\/nav>/)[1];
  assert.match(nav(home), /href="\/archive\/" data-group="entrance">全部文章<\/a>/);
  assert.match(nav(home), /href="\/about\/" data-group="entrance">关于<\/a>/);
  assert.match(nav(listing), /href="\/archive\/tutorials\/" data-group="section" aria-current="page">功能教程/);
  assert.doesNotMatch(nav(listing), /href="\/archive\/"[^>]*aria-current/);
  assert.doesNotMatch(nav(await page('en')), /全部文章/);
  assert.match(listing, /class="resource-card" href="\/news\/first\/"/);
  assert.match(await page('en'), /English guide/);
  assert.doesNotMatch(await page('en'), /校验 &lt;标题&gt;/);
  await writeFile(join(pack, 'assets/theme.css'), 'corrupt');
  await assert.rejects(attachSitePresentation({site, source, target, manifest}), /checksum mismatch/);
  const another = profiles.find(s => s.id === 'metho');
  assert.equal(await attachSitePresentation({site:another, source, target, manifest}), manifest);
});
