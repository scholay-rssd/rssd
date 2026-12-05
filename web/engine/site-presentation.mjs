import {lstat, mkdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parse, parseFragment, serialize, serializeOuter} from 'parse5';
import {digest} from '../../admin/model.mjs';
import {escapeHtml as esc} from '../modules/shared.mjs';
import {feedPageSize} from './content-feed.mjs';
import {byteHash} from './theme-homepage.mjs';
import {navigationForSite} from './site-navigation.mjs';
import {navigationMatchLength} from '../../contracts/site-navigation.mjs';

const templates = ['header', 'footer', 'hub', 'article', 'group', 'card'];
const attr = (node, name) => node?.attrs?.find(item => item.name === name)?.value;
const is = tag => node => node.tagName === tag;
const hasClass = name => node => attr(node, 'class')?.split(/\s+/).includes(name);
const withId = id => node => attr(node, 'id') === id;
const text = node => node?.value ?? (node?.childNodes || []).map(text).join('');
const outer = node => node ? serializeOuter(node) : '';
function *descendants(node) {
  for (const child of node?.childNodes || []) {
    yield child;
    yield *descendants(child);
  }
}
function find(node, predicate) {
  for (const child of descendants(node)) if (predicate(child)) return child;
}
function replace(node, markup = '') {
  const siblings = node.parentNode.childNodes;
  siblings.splice(siblings.indexOf(node), 1, ...parseFragment(markup).childNodes);
}
const link = (url, label) => `<a href="${esc(url)}">${esc(label)}</a>`;
function fill(template, values) {
  return template.replace(/\{\{([a-z][a-zA-Z]*)\}\}/g, (_, name) => {
    if (!Object.hasOwn(values, name)) throw Error('Unknown presentation slot: ' + name);
    return values[name];
  });
}

const bundledPack = fileURLToPath(new URL('./help-presentation/', import.meta.url));
async function installPack(source, target, manifest) {
  const root = join(source, 'sites/presentations', manifest.siteId);
  try { if (!(await lstat(root)).isDirectory()) throw Error('Invalid presentation directory'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return installPackDir(bundledPack, manifest.siteId, target, manifest); }
  return installPackDir(root, manifest.siteId, target, manifest);
}
async function installPackDir(root, siteId, target, manifest) {
  let stat;
  try { stat = await lstat(root); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  if (!stat.isDirectory()) throw Error('Invalid presentation directory');
  const file = join(root, 'presentation.json');
  if (!(await lstat(file)).isFile()) throw Error('Invalid presentation manifest');
  const raw = await readFile(file), pack = JSON.parse(raw);
  if (pack.version !== 1 || pack.siteId !== siteId || pack.siteId !== manifest.siteId || !/^[a-f\d]{40}$/.test(pack.revision)
      || templates.some(name => typeof pack.templates?.[name] !== 'string' || !pack.templates[name])
      || !pack.assets?.[pack.stylesheet] || !pack.stylesheet.endsWith('.css')
      || !pack.assets?.[pack.favicon] || !/\.(svg|png|ico)$/.test(pack.favicon)) {
    throw Error('Invalid site presentation pack');
  }
  const assetRoot = join(root, 'assets');
  if (!(await lstat(assetRoot)).isDirectory()) throw Error('Invalid presentation assets directory');
  for (const [name, hash] of Object.entries(pack.assets)) {
    const parts = name.split('/');
    if (parts.some(p => !/^[a-z\d][a-z\d._-]*$/i.test(p)) || !/\.(css|svg|png|ico|webp|woff2)$/i.test(name)) throw Error('Invalid presentation asset path');
    let path = assetRoot;
    for (const [i, part] of parts.entries()) {
      path = join(path, part);
      const stat = await lstat(path);
      if (!(i === parts.length - 1 ? stat.isFile() : stat.isDirectory())) throw Error('Invalid presentation asset');
    }
    const bytes = await readFile(path);
    if (byteHash(bytes) !== hash) throw Error('Presentation asset checksum mismatch: ' + name);
    const output = 'presentation/' + name;
    await mkdir(dirname(join(target, output)), {recursive:true});
    await writeFile(join(target, output), bytes);
    manifest.byteHashes[output] = hash;
  }
  manifest.presentation = {version:1, revision:pack.revision, sha256:byteHash(raw)};
  return pack;
}

function cardMarkup(template, item, section) {
  const values = {
    url:esc(item.route), title:esc(item.title), summary:esc(item.summary || ''),
    category:esc(item.category || section?.name || ''), date:esc(item.dateLabel || item.date || ''),
  };
  if (template.includes('{{cover}}')) values.cover = item.cover?.src ? `<img class="help-card-cover" src="${esc(item.cover.src)}" alt="${esc(item.cover.alt || '')}">` : '';
  return fill(template, values);
}
function languageMenu(controlHtml) {
  if (!controlHtml) return '';
  const fragment = parseFragment(controlHtml);
  const links = [...descendants(fragment)].filter(node => node.tagName === 'a' && attr(node, 'href'));
  if (!links.length) return controlHtml;
  const options = links.map(node => {
    const href = attr(node, 'href'), current = attr(node, 'aria-current') === 'page';
    const label = attr(node, 'lang') === 'en' ? 'English' : '中文';
    return `<option value="${esc(href)}"${current ? ' selected' : ''}>${label}</option>`;
  }).join('');
  return `<label class="site-language-control"><span class="visually-hidden">语言</span><select class="help-language-select" aria-label="语言" onchange="if(this.value)location.assign(this.value)">${options}</select></label>`;
}
function searchBox(english) {
  return `<form class="help-top-search" action="${english ? '/en/' : '/archive/'}" role="search"><label for="help-top-q">${english ? 'Search' : '搜索'}</label><input id="help-top-q" name="q" type="search" placeholder="${english ? 'Search guides' : '搜索教程、演示或方法'}"></form>`;
}

function renderPage(raw, route, {site, pack, feed, editions, names}) {
  const page = parse(raw), body = find(page, is('body'));
  if (attr(body, 'data-site') !== site.id) return raw;
  const header = body.childNodes.find(is('header')), main = body.childNodes.find(is('main')), footer = body.childNodes.find(is('footer'));
  if (!header || !main || !footer) return raw;
  const head = find(page, is('head')), english = route.startsWith('/en/'), home = english ? '/en/' : '/';
  const siteName = english ? names.name : site.name;
  const sections = feed.sections.filter(s => !s.legacy);
  // Chinese pages use the site's configured navigation, so the fixed entrances
  // (all articles, about) appear beside the sections as on every other site.
  const configured = english ? [] : navigationForSite(site);
  const best = Math.max(0, ...configured.map(item => navigationMatchLength(item, route)));
  const navigation = english ? [{route:home,name:siteName},{route:'/',name:'中文'}] :
    configured.map(item => ({route:item.href, name:item.label, group:item.group, current:best > 0 && navigationMatchLength(item, route) === best}));
  const sectionName = s => english ? names.sections?.[s.id] || s.name : s.name;
  const navLinks = navigation.map(s => `<a class="presentation-nav-link" href="${esc(s.route)}"${s.group ? ` data-group="${esc(s.group)}"` : ''}${(s.current ?? route === s.route) ? ' aria-current="page"' : ''}>${esc(s.name)}</a>`).join('');
  const homeLink = `<a href="${esc(home)}"${route === home ? ' aria-current="page"' : ''}>${english ? 'Home' : '首页'}</a>`;
  const shared = {siteName:esc(siteName), homeUrl:home, homeLabel:english ? 'Help' : '帮助中心', homeLink, navigation:navLinks};
  const listingNode = find(main, hasClass('content-feed'));
  let movedSearch = '';
  if (listingNode) {
    const form = find(listingNode, withId('feed-search-form'));
    if (form) {movedSearch = serializeOuter(form).replace('<form ', '<form class="help-top-search" '); replace(form, '');}
    const sidebar = find(listingNode, hasClass('feed-sidebar'));
    if (sidebar) replace(sidebar, '');
  }
  let headerMarkup = fill(pack.templates.header, {...shared, language:languageMenu(outer(find(header, hasClass('site-language-control'))))});
  if (!headerMarkup.includes('help-top-search')) headerMarkup = headerMarkup.replace('</header>', (movedSearch || searchBox(english)) + '</header>');
  replace(header, headerMarkup);
  const footerLinks = link(english ? '/en/content-feed.xml' : '/content-feed.xml', 'RSS') + outer(find(footer, hasClass('site-family')));
  replace(footer, fill(pack.templates.footer, {...shared, footerLinks}));
  const title = find(main, is('h1'));
  const description = attr(find(head, n => n.tagName === 'meta' && attr(n, 'name') === 'description'), 'content') || '';
  const record = english ? editions.find(r => r.route === route) : feed.records.find(r => r.route === route);
  const article = find(main, hasClass('rssd-article'));
  const original = record?.sourceUrl ? feed.records.find(r => site.origin + r.route === record.sourceUrl) : record;
  const section = feed.sections.find(s => s.id === original?.section);
  const hero = {eyebrow:esc(section ? sectionName(section) : siteName), title:esc(text(title) || siteName), lead:esc(description)};
  let layout;
  if (article) {
    const articleHeading = find(article, hasClass('rssd-article-heading'));
    if (articleHeading) replace(articleHeading);
    const crumbs = [link(home, siteName)];
    if (section && !english) crumbs.push(link(section.route, section.name));
    const entries = Array.from(descendants(article)).filter(n => /^h[23]$/.test(n.tagName) && attr(n, 'id'));
    const tocLabel = english ? 'On this page' : '本文目录';
    const toc = entries.length ? `<nav class="presentation-toc" aria-label="${tocLabel}">${entries.map(n => link('#' + attr(n, 'id'), text(n))).join('')}</nav>` : '';
    layout = fill(pack.templates.article, {...shared, ...hero, lead:esc(record?.summary || ''), content:serialize(article), toc, tocLabel,
      breadcrumbs:crumbs.join(' <span aria-hidden="true">/</span> '), meta:esc(record?.dateLabel || record?.date || '')});
    // Retain the article identity, language state and gallery hooks on the
    // component's semantic article even though its heading moved into the hero.
    const fragment = parseFragment(layout), shellArticle = find(fragment, is('article'));
    if (!shellArticle) throw Error('Presentation has no article slot');
    const classes = [attr(shellArticle, 'class'), attr(article, 'class')].filter(Boolean).join(' ');
    shellArticle.attrs = [...shellArticle.attrs.filter(a => a.name !== 'class'), {name:'class', value:classes},
      ...article.attrs.filter(a => a.name.startsWith('data-'))];
    layout = serialize(fragment);
  } else if (route === home) {
    const records = english ? editions : feed.records;
    const count = s => records.filter(r => s.members?.includes(r.section)).length;
    const doors = sections.map(s => `<a class="help-door" href="${esc(s.route)}"><strong>${esc(sectionName(s))}</strong><p>${esc(s.description || '')}</p><span>${count(s)}${english ? '' : ' 篇'}</span></a>`).join('');
    const recent = records.slice().sort((a, b) => String(b.dateLabel || b.date || '').localeCompare(String(a.dateLabel || a.date || ''))).slice(0, 4);
    const cards = recent.map(r => cardMarkup(pack.templates.card, r, sections.find(s => s.members?.includes(r.section)) || {name:''})).join('');
    const content = `<nav class="help-doors" aria-label="${english ? 'Sections' : '从四个栏目开始'}">${doors}</nav><section class="help-recent"><div class="help-recent-head"><h2>${english ? 'Recent' : '最近更新'}</h2><a href="${english ? '/en/' : '/archive/'}">${english ? 'All' : '全部文章'}</a></div><div class="help-card-grid">${cards}</div></section>`;
    layout = fill(pack.templates.hub, {...shared, ...hero, eyebrow:'', title:english ? 'What do you need to do?' : '要办哪一件？', lead:'', content});
  } else {
    const listing = find(main, hasClass('content-feed'));
    const heading = title?.parentNode;
    if (listing && heading?.tagName === 'header') {
      const lead = heading.childNodes.filter(is('p')).at(-1);
      if (lead) hero.lead = esc(text(lead));
      replace(heading);
      const selected = feed.sections.find(s => s.id === attr(listing, 'data-feed-section'));
      const items = selected ? feed.records.filter(r => selected.members.includes(r.section)) : feed.records;
      const start = (Number(route.match(/\/page\/(\d+)\/$/)?.[1] || 1) - 1) * feedPageSize;
      const entries = find(listing, withId('feed-entries'));
      const cards = items.slice(start, start + feedPageSize).map(item => cardMarkup(pack.templates.card, item, selected || {name:'全部内容'})).join('');
      if (entries) entries.childNodes = parseFragment(cards || `<p class="presentation-empty">${english ? 'No articles yet.' : '暂无公开文章。'}</p>`).childNodes;
    } else if (title) {
      replace(title);
    }
    layout = fill(pack.templates.hub, {...shared, ...hero, content:serialize(main)});
  }
  replace(main, layout);

  for (const node of [...head.childNodes]) {
    const href = attr(node, 'href') || '', rel = attr(node, 'rel') || '';
    if (node.tagName === 'link' && (/^(?:shortcut icon|icon|apple-touch-icon)$/.test(rel) || ['/site-theme.css','/organization/style.css'].includes(href) || /^\/export\/[^/]+\/article\.css$/.test(href))) replace(node);
    if (node.tagName === 'style' && text(node).startsWith(':root{--accent:')) replace(node);
    if (node.tagName === 'meta' && ['theme-color','color-scheme'].includes(attr(node, 'name'))) replace(node);
  }
  const asset = name => '/presentation/' + name + '?v=' + pack.assets[name].slice(0, 12);
  head.childNodes.push(...parseFragment(`<link rel="icon" href="${esc(asset(pack.favicon))}"><link rel="stylesheet" href="${esc(asset(pack.stylesheet))}">`).childNodes);
  return serialize(page);
}

export async function attachSitePresentation({site, source, target, manifest, languagePack}) {
  if (site.id !== 'scholay-help') return manifest;
  const pack = await installPack(source, target, manifest) || await installPackDir(bundledPack, site.id, target, manifest);
  if (!pack) return manifest;
  const read = async name => JSON.parse(await readFile(join(target, name), 'utf8'));
  const feed = await read('content-feed-index.json');
  const editions = Object.hasOwn(manifest.hashes, 'language-editions.json') ? (await read('language-editions.json')).editions : [];
  const names = languagePack?.locales?.en || {name:site.name, slogan:site.slogan};
  const files = Object.keys(manifest.hashes).filter(f => /(?:^|\/)index\.html$/.test(f) && !f.startsWith('export/'));
  for (const file of files) {
    const path = join(target, file), raw = await readFile(path, 'utf8');
    const after = renderPage(raw, '/' + file.slice(0, -'index.html'.length), {site, pack, feed, editions, names});
    if (after === raw) continue;
    await writeFile(path, after);
    manifest.hashes[file] = digest(after);
    if (Object.hasOwn(manifest.byteHashes, file)) manifest.byteHashes[file] = byteHash(after);
  }
  await writeFile(join(target, 'release.json'), JSON.stringify(manifest));
  return manifest;
}
