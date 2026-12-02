// ==UserScript==
// @name Reverend Insanity Wiki Companion
// @namespace local.novelreader.ri
// @version 2.0.0
// @match https://biquges123.com/*
// @match https://www.biquges123.com/*
// @match https://novel543.com/*
// @match https://www.novel543.com/*
// @match https://ixdzs.tw/*
// @match https://www.ixdzs.tw/*
// @match https://twp.zhys.tw/*
// @require https://cdn.jsdelivr.net/npm/opencc-js@1.0.5/dist/umd/full.js
// @require https://cdn.jsdelivr.net/npm/pinyin-pro@3.26.0/dist/index.js
// @grant GM_xmlhttpRequest
// @grant GM_getValue
// @grant GM_setValue
// @connect reverend-insanity.fandom.com
// @connect translate.googleapis.com
// @run-at document-start
// ==/UserScript==
(() => {
'use strict';

const BASE = 'https://reverend-insanity.fandom.com';
const LEARNED = 'ri-wiki-matches';

// Names that need no guessing. Keys are simplified Chinese.
const BUILT_IN = {
    '吞江蟾': 'River Swallowing Toad', '月光蛊': 'Moonlight Gu', '玉皮蛊': 'Jade Skin Gu', '酒虫': 'Liquor Worm', '九眼酒虫': 'Nine Eyes Liquor Worm',
    '春秋蝉': 'Spring Autumn Cicada', '方源': 'Fang Yuan', '方正': 'Fang Zheng', '青茅山': 'Qing Mao Mountain', '江凡': 'Jiang Fan'
};
// Last characters that are usually translated in a wiki title, not romanised.
const ENDINGS = { '蛊': 'Gu', '山': 'Mountain', '族': 'Clan', '家': 'Clan', '寨': 'Village', '城': 'City', '宗': 'Sect', '派': 'Sect', '门': 'Sect', '洞天': 'Grotto Heaven', '福地': 'Blessed Land' };
// A name is unlikely to start or end with one of these.
const NOT_EDGE = new Set('的了着过吗呢吧啊么是在就也都把被将让向对与和及或但却又再还很更最这那其某每他她它我你您们个些只便即则而且并所到从给为以说看想要没有得');

const root = () => document.getElementById('cnr-root');
const content = () => root()?.querySelector('#cnr-content');
const isHan = c => /\p{Script=Han}/u.test(c || '');

// ---------- Chinese helpers ----------

let toSimplified = null;
function simplify(text) {
    if (toSimplified === null) {
        try { toSimplified = OpenCC.Converter({ from: 'tw', to: 'cn' }); } catch { toSimplified = false; }
    }
    const value = toSimplified ? toSimplified(text) : text;
    return value.replace(/[蠱蟲蟬]/g, c => ({ '蠱': '蛊', '蟲': '虫', '蟬': '蝉' }[c]));
}

const capital = word => word ? word[0].toUpperCase() + word.slice(1) : word;
function romanise(text) {
    try {
        const list = pinyinPro.pinyin(text, { toneType: 'none', type: 'array', mode: 'surname', surname: 'head', v: true });
        if (list.length !== [...text].length || !list.every(s => /^[a-zü]+$/i.test(s))) return '';
        return list.map(s => capital(s.replace(/[vü]/g, 'u'))).join(' ');
    } catch { return ''; }
}

const SMALL_WORDS = new Set(['of', 'the', 'and', 'a', 'in', 'on']);
const titleCase = text => text.trim().replace(/[.。]+$/, '').split(/\s+/)
    .map((w, i) => i && SMALL_WORDS.has(w.toLowerCase()) ? w.toLowerCase() : capital(w)).join(' ');

// ---------- Remote requests ----------

function request(url) {
    return new Promise((resolve, reject) => GM_xmlhttpRequest({
        method: 'GET', url, timeout: 15000,
        onload: r => {
            try {
                if (r.status !== 200) throw Error('HTTP ' + r.status);
                resolve(JSON.parse(r.responseText));
            } catch (e) { reject(e); }
        },
        onerror: () => reject(Error('Connection failed')),
        ontimeout: () => reject(Error('Request timed out'))
    }));
}

async function api(params) {
    const json = await request(BASE + '/api.php?' + new URLSearchParams({ format: 'json', formatversion: '2', ...params }));
    if (json.error) throw Error(json.error.info || 'Wiki error');
    return json;
}

const translations = new Map();
async function translate(list) {
    const wanted = list.filter(t => !translations.has(t));
    if (wanted.length) {
        try {
            const data = await request('https://translate.googleapis.com/translate_a/single?' +
                new URLSearchParams({ client: 'gtx', sl: 'zh-CN', tl: 'en', dt: 't', q: wanted.join('\n') }));
            const lines = (data[0] || []).map(row => row?.[0] || '').join('').split('\n');
            if (lines.length === wanted.length) wanted.forEach((t, i) => translations.set(t, lines[i].trim()));
        } catch (e) { console.debug('RI wiki: translation unavailable', e); }
    }
    return list.map(t => translations.get(t) || '');
}

// ---------- Matching a Chinese term to articles ----------

const learned = () => { try { return GM_getValue(LEARNED, null) || {}; } catch { return {}; } };
function remember(term, title) {
    const all = { ...learned() };
    if (title) all[term] = title; else delete all[term];
    GM_setValue(LEARNED, all);
}
const knownTitle = term => learned()[term] || BUILT_IN[term] || '';

// Every stretch of Chinese text that covers the clicked character.
function stretches(text, index, longest = 6) {
    const out = [];
    for (let start = Math.max(0, index - longest + 1); start <= index; start++) {
        for (let end = Math.max(index + 1, start + 2); end <= Math.min(text.length, start + longest); end++) {
            const part = text.slice(start, end);
            if ([...part].every(isHan)) out.push(part);
        }
    }
    return out.sort((a, b) => b.length - a.length);
}

const endingOf = term => Object.keys(ENDINGS).find(e => term.length > e.length && term.endsWith(e)) || '';

// The most likely word around the click, used when nothing matches.
function bestGuess(text, index) {
    let start = index, end = index + 1;
    if (typeof Intl.Segmenter === 'function') {
        const part = new Intl.Segmenter('zh', { granularity: 'word' }).segment(text).containing(index);
        if (part) { start = part.index; end = start + part.segment.length; }
    }
    // Reach forward to a nearby "Gu", "worm" and the like.
    const tail = text.slice(index, index + 5).search(/[蛊虫蝉蟾]/);
    if (tail >= 0 && [...text.slice(start, index + tail + 1)].every(isHan)) end = Math.max(end, index + tail + 1);
    return text.slice(start, end);
}

// Title guesses for a set of terms: pinyin for names, translation for the rest.
async function guesses(terms) {
    const out = new Map(); // guessed title -> term
    const add = (title, term) => { if (title && !out.has(title) && !/[|#<>\[\]{}\n]/.test(title)) out.set(title, term); };
    const english = await translate(terms);
    terms.forEach((term, i) => {
        const ending = endingOf(term);
        if (term.length <= 4) add(romanise(term), term);
        if (ending) {
            const stem = romanise(term.slice(0, -ending.length));
            if (stem) add(stem + ' ' + ENDINGS[ending], term);
        }
        if (term.startsWith('古月') && term.length > 3) add(romanise(term.slice(2)), term);
        if (english[i]) {
            const title = titleCase(english[i]);
            add(title, term);
            add(title.replace(/ and /gi, ' '), term);
            add(title.replace(/^The /, ''), term);
        }
    });
    // "X蛊": translate the stem, then add "Gu".
    const gu = terms.filter(t => t.length > 1 && t.endsWith('蛊'));
    const stems = await translate(gu.map(t => t.slice(0, -1)));
    gu.forEach((term, i) => { if (stems[i]) add(titleCase(stems[i]) + ' Gu', term); });
    return out;
}

// Which of the guessed titles are real articles?
async function existing(map) {
    const titles = [...map.keys()];
    const found = new Map(); // article title -> term
    for (let i = 0; i < titles.length; i += 50) {
        const batch = titles.slice(i, i + 50);
        const json = await api({ action: 'query', titles: batch.join('|'), redirects: '1' });
        const step = new Map();
        for (const key of ['normalized', 'redirects']) for (const r of json.query?.[key] || []) step.set(key + r.from, r.to);
        const pages = new Set((json.query?.pages || []).filter(p => !p.missing && !p.invalid).map(p => p.title));
        for (const asked of batch) {
            let title = step.get('normalized' + asked) || asked;
            title = step.get('redirects' + title) || title;
            if (!pages.has(title)) continue;
            const term = map.get(asked);
            if (!found.has(title) || found.get(title).length < term.length) found.set(title, term);
        }
    }
    return [...found].map(([title, term]) => ({ title, term }));
}

async function search(queries) {
    const out = new Map();
    for (const query of [...new Set(queries.filter(Boolean))]) {
        const json = await api({ action: 'query', list: 'search', srsearch: query, srnamespace: '0', srlimit: '8' });
        for (const hit of json.query?.search || []) {
            if (hit.title.includes('/') || out.has(hit.title)) continue;
            const snippet = new DOMParser().parseFromString(hit.snippet || '', 'text/html').body.textContent.trim();
            out.set(hit.title, { title: hit.title, snippet });
        }
    }
    return [...out.values()].slice(0, 8);
}

// Returns {term, title, others} when confident, otherwise {term, options}.
async function resolve(target) {
    const clicked = target.text !== undefined;
    const terms = clicked ? stretches(target.text, target.index) : [target.term];
    const known = terms.find(knownTitle);
    if (known) return { term: known, title: knownTitle(known), others: [] };

    const likely = clicked ? bestGuess(target.text, target.index) : target.term;
    const candidates = terms
        .filter(t => !clicked || (!NOT_EDGE.has(t[0]) && !NOT_EDGE.has(t.at(-1))))
        .filter(t => t.length <= 12);
    if (likely.length > 1 && !candidates.includes(likely)) candidates.unshift(likely);

    if (candidates.length) {
        const found = await existing(await guesses(candidates));
        if (found.length) {
            // The longest matching stretch of text wins. A tie is for the reader to settle.
            const longest = Math.max(...found.map(f => f.term.length));
            const best = found.filter(f => f.term.length === longest);
            const others = found.filter(f => f.term.length < longest).sort((a, b) => b.term.length - a.term.length);
            if (best.length === 1) return { term: best[0].term, title: best[0].title, others };
            return { term: best[0].term, options: [...best, ...others] };
        }
    }
    const term = likely || target.term || target.text[target.index];
    const [english] = await translate([term]);
    return { term, options: await search([term, english]), uncertain: true, query: english || romanise(term) || term };
}

// ---------- Reading an article ----------

const articles = new Map();
const SKIP_SECTIONS = /history|plot|story|biography|synopsis|trivia|gallery|reference|navigation|fight|relationship|death|achievement|cultivation|quote|appearances|chapter/i;
const FIRST_SECTIONS = /description|introduction|overview|information|summary|function|effect|abilit|usage|appearance|personality/i;

function pictureOf(doc) {
    const img = doc.querySelector('.portable-infobox .pi-image img, aside.portable-infobox figure img, table.infobox img');
    const source = img?.getAttribute('data-src') || img?.getAttribute('src');
    if (!source) return '';
    try {
        const url = new window.URL(source, BASE);
        return url.protocol === 'https:' && /(^|\.)(wikia\.nocookie\.net|fandom\.com)$/i.test(url.hostname) ? url.href : '';
    } catch { return ''; }
}

function parseArticle(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const picture = pictureOf(doc);
    const facts = [...doc.querySelectorAll('.portable-infobox .pi-data')].map(row => [
        row.querySelector('.pi-data-label')?.textContent.trim(),
        row.querySelector('.pi-data-value')?.textContent.replace(/\[\d+\]/g, '').replace(/\s+/g, ' ').trim()
    ]).filter(([label, value]) => label && value && value.length < 200).slice(0, 12);
    const links = [...doc.querySelectorAll('.mw-parser-output li a[href^="/wiki/"]')]
        .map(a => a.getAttribute('title')).filter(t => t && !t.includes(':'));
    doc.querySelectorAll('aside, table, style, script, noscript, figure, .toc, #toc, .navbox, .mw-editsection, .reference, .references, ' +
        '.quote, .cquote, blockquote, .thumb, .notice, .mbox, .gallery, .wikia-gallery, .hatnote, .dablink').forEach(n => n.remove());
    const sections = [{ name: '', lines: [] }];
    for (const node of doc.body.querySelectorAll('h2, h3, p, li')) {
        const text = node.textContent.replace(/\[\d*\]/g, '').replace(/\s+/g, ' ').trim();
        if (/^H[23]$/.test(node.tagName)) sections.push({ name: text, lines: [], level: node.tagName });
        // Skips pointers to other pages and opening quotations.
        else if (text.length > 1 && !node.parentElement.closest('li') && !/^(main article|see also)\b|^["“].*(["”]$|[—~―])/i.test(text)) {
            sections.at(-1).lines.push(node.tagName === 'LI' ? '• ' + text : text);
        }
    }
    // A subsection of a skipped section is skipped too.
    let skipping = false;
    const usable = sections.filter(s => {
        if (s.level === 'H3' && skipping) return false;
        skipping = !!s.name && SKIP_SECTIONS.test(s.name);
        return !skipping && s.lines.length;
    });
    const lead = usable.find(s => !s.name)?.lines || [];
    let summary = lead.slice(0, 2), rest = [{ name: '', lines: lead.slice(2) }, ...usable.filter(s => s.name)];
    let heading = '';
    if (summary.join('').length < 40) {
        const pick = rest.find(s => s.name && FIRST_SECTIONS.test(s.name));
        if (pick) {
            heading = pick.name;
            summary = [...summary, ...pick.lines.slice(0, 2)];
            rest = rest.map(s => s === pick ? { name: s.name, lines: s.lines.slice(2) } : s);
        }
    }
    return { picture, facts, links, heading, summary, rest: rest.filter(s => s.lines.length) };
}

async function article(title) {
    if (articles.has(title)) return articles.get(title);
    const json = await api({ action: 'parse', page: title, prop: 'text|categories', redirects: '1' });
    const html = typeof json.parse?.text === 'string' ? json.parse.text : json.parse?.text?.['*'];
    const result = parseArticle(html || '');
    result.title = json.parse?.title || title;
    result.ambiguous = (json.parse?.categories || []).some(c => /disambig/i.test(c.category || c['*'] || '')) ||
        /\bmay (also )?refer to\b/i.test(result.summary.join(' '));
    articles.set(title, result);
    return result;
}

// Cut at a sentence end so a long paragraph stays a summary.
function shorten(text, limit) {
    if (text.length <= limit) return [text, ''];
    const head = text.slice(0, limit);
    const stop = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '));
    const cut = stop > limit * 0.4 ? stop + 1 : head.lastIndexOf(' ');
    return [text.slice(0, cut) + (stop > limit * 0.4 ? '' : '…'), text.slice(cut).trim()];
}

// ---------- The pop-up ----------

// Uses the reader's theme where it has one, with dark fallbacks otherwise.
const CSS = `
#cnr-root #cnr-ri-wiki { position: fixed; z-index: 2147483647; box-sizing: border-box; width: min(440px, calc(100vw - 24px)); max-height: min(70vh, calc(100vh - 24px)); overflow: auto; overscroll-behavior: contain; padding: 18px; border: 1px solid var(--cx-line, #ffffff26); border-radius: 16px; background: var(--cx-panel-dense, rgba(35,37,44,.92)); -webkit-backdrop-filter: var(--cx-blur, blur(22px)); backdrop-filter: var(--cx-blur, blur(22px)); color: var(--cx-ink, #eee); box-shadow: var(--cx-shadow, 0 8px 32px #0007); font-family: var(--cx-ui-font, system-ui, sans-serif); line-height: 1.6; text-align: left; writing-mode: horizontal-tb !important; direction: ltr !important; user-select: text; scrollbar-width: thin; }
#cnr-root #cnr-ri-wiki * { box-sizing: border-box; writing-mode: horizontal-tb; letter-spacing: normal; text-indent: 0; }
#cnr-root #cnr-ri-wiki .ri-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
#cnr-root #cnr-ri-wiki .ri-term { font-size: 1.55em; font-weight: 600; line-height: 1.3; }
#cnr-root #cnr-ri-wiki .ri-source { opacity: .65; font-size: .8em; margin-bottom: 10px; }
#cnr-root #cnr-ri-wiki h3 { margin: 0 0 8px; padding: 0; font-size: 1.15em; font-weight: 650; text-align: left; color: inherit; }
#cnr-root #cnr-ri-wiki h4 { margin: 12px 0 4px; padding: 0; font-size: .95em; font-weight: 650; color: var(--cx-accent, #a6c8fa); }
#cnr-root #cnr-ri-wiki p { margin: 0 0 9px; padding: 0; text-align: left; }
#cnr-root #cnr-ri-wiki button { all: unset; box-sizing: border-box; cursor: pointer; border: 1px solid var(--cx-line, #ffffff30); border-radius: 9px; padding: 6px 12px; font: 500 .87em/1.4 var(--cx-ui-font, system-ui, sans-serif); text-align: center; }
#cnr-root #cnr-ri-wiki button:hover { background: var(--cx-hover, #ffffff14); }
#cnr-root #cnr-ri-wiki button:focus-visible, #cnr-root #cnr-ri-wiki input:focus-visible { outline: 2px solid var(--cx-accent, #a6c8fa); outline-offset: 1px; }
#cnr-root #cnr-ri-wiki .ri-close { flex: none; width: 34px; height: 34px; padding: 0; border: 0; font-size: 22px; line-height: 34px; }
#cnr-root #cnr-ri-wiki .ri-option { display: block; width: 100%; margin-bottom: 7px; padding: 9px 12px; text-align: left; }
#cnr-root #cnr-ri-wiki .ri-option strong { display: block; font-size: 1.05em; }
#cnr-root #cnr-ri-wiki .ri-option span { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; opacity: .7; font-weight: 400; }
#cnr-root #cnr-ri-wiki img { float: right; width: 34%; max-width: 160px; max-height: 230px; object-fit: contain; margin: 0 0 8px 14px; border-radius: 9px; cursor: zoom-in; }
#cnr-root #cnr-ri-wiki dl { display: grid; grid-template-columns: auto 1fr; gap: 3px 12px; margin: 8px 0; font-size: .9em; }
#cnr-root #cnr-ri-wiki dt { opacity: .65; } #cnr-root #cnr-ri-wiki dd { margin: 0; }
#cnr-root #cnr-ri-wiki .ri-actions { clear: both; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 12px; }
#cnr-root #cnr-ri-wiki a { color: var(--cx-accent, #a6c8fa); font-size: .87em; text-decoration: underline; text-underline-offset: 2px; margin-left: auto; }
#cnr-root #cnr-ri-wiki form { display: flex; gap: 7px; margin: 10px 0 0; }
#cnr-root #cnr-ri-wiki input { flex: 1; min-width: 0; height: auto; margin: 0; padding: 7px 10px; border: 1px solid var(--cx-line, #ffffff30); border-radius: 9px; background: var(--cx-hover, #ffffff10); color: inherit; font: 400 .9em/1.4 var(--cx-ui-font, system-ui, sans-serif); }
#cnr-root #cnr-ri-wiki small { display: block; margin-top: 10px; opacity: .6; font-size: .75em; }
`;

let panel = null, serial = 0, anchor = { x: 0, y: 0 }, watcher = null;

function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
}
function button(parent, text, run, className) {
    const b = el('button', text, className);
    b.type = 'button';
    b.onclick = e => { e.preventDefault(); e.stopPropagation(); run(); };
    parent.append(b);
    return b;
}
const wikiURL = title => BASE + '/wiki/' + encodeURIComponent(title.replace(/ /g, '_')).replace(/%2F/g, '/');
const searchURL = query => BASE + '/wiki/Special:Search?query=' + encodeURIComponent(query);
function externalLink(parent, text, href) {
    const a = el('a', text);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    parent.append(a);
}

function close() {
    serial++;
    watcher?.disconnect();
    panel?.remove();
    panel = null;
}

function place() {
    if (!panel) return;
    const width = panel.offsetWidth, height = panel.offsetHeight;
    const below = anchor.y + 14, above = anchor.y - height - 14;
    const top = below + height <= innerHeight - 8 ? below : above >= 8 ? above : innerHeight - height - 8;
    panel.style.left = Math.max(8, Math.min(anchor.x, innerWidth - width - 8)) + 'px';
    panel.style.top = Math.max(8, top) + 'px';
}

function openPanel(x, y) {
    close();
    // One pop-up at a time: put away the dictionary's pop-up and toolbar.
    root().querySelectorAll('#cnr-dictionary-popup, .cnr-selection-actions').forEach(n => n.remove());
    if (!root().querySelector('#cnr-ri-wiki-style')) {
        const style = el('style', CSS);
        style.id = 'cnr-ri-wiki-style';
        root().append(style);
    }
    anchor = { x, y };
    panel = el('div', '', 'cx-ui');
    panel.id = 'cnr-ri-wiki';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Reverend Insanity Wiki');
    let size = 16;
    try { size = Number(JSON.parse(localStorage.getItem('cnr-settings-v1'))?.dictionarySize) || size; } catch {}
    panel.style.fontSize = size + 'px';
    for (const type of ['wheel', 'touchstart', 'touchmove', 'touchend', 'pointerdown', 'pointerup', 'mousedown', 'keyup']) {
        panel.addEventListener(type, e => e.stopPropagation());
    }
    root().append(panel);
    watcher = new ResizeObserver(place);
    watcher.observe(panel);
}

function frame(term) {
    panel.replaceChildren();
    panel.scrollTop = 0;
    const head = el('div', '', 'ri-head');
    head.append(el('div', term, 'ri-term'));
    button(head, '×', close, 'ri-close').setAttribute('aria-label', 'Close');
    const body = el('div');
    panel.append(head, el('div', 'Reverend Insanity Wiki', 'ri-source'), body);
    return body;
}

function searchBox(body, term, query) {
    const form = el('form'), input = el('input');
    input.type = 'search';
    input.value = query || '';
    input.placeholder = 'Search the wiki in English';
    input.setAttribute('aria-label', input.placeholder);
    form.append(input);
    const go = () => {
        const wanted = input.value.trim();
        if (wanted) run(term, async () => ({ term, options: await search([wanted]), uncertain: true, query: wanted }));
    };
    button(form, 'Search', go);
    form.onsubmit = e => { e.preventDefault(); go(); };
    body.append(form);
}

function showOptions(state) {
    const body = frame(state.term);
    if (state.options.length) {
        body.append(el('p', state.uncertain ? 'No certain match. Which one do you mean?' : 'Several articles match. Which one do you mean?'));
        for (const option of state.options) {
            const b = button(body, '', () => {
                // The choice is remembered for the Chinese text it matched.
                const term = option.term || state.term;
                remember(term, option.title);
                showArticle({ term, title: option.title, others: state.options.filter(o => o !== option), choices: state });
            }, 'ri-option');
            b.append(el('strong', option.title));
            const note = option.snippet || (option.term && option.term !== state.term ? 'Matches ' + option.term : '');
            if (note) b.append(el('span', note));
        }
    } else body.append(el('p', `No article found for “${state.term}”. Try its English name.`));
    searchBox(body, state.term, state.query);
    const actions = el('div', '', 'ri-actions');
    externalLink(actions, 'Search on the website ↗', searchURL(state.query || state.term));
    body.append(actions);
}

async function showArticle(state) {
    const id = ++serial;
    let body = frame(state.term);
    body.append(el('p', 'Loading article…'));
    try {
        const data = await article(state.title);
        if (id !== serial || !panel) return;
        if (data.ambiguous && data.links.length) {
            return showOptions({ term: state.term, options: [...new Set(data.links)].slice(0, 10).map(title => ({ title })) });
        }
        body = frame(state.term);
        if (data.picture) {
            const image = el('img');
            image.alt = data.title;
            image.referrerPolicy = 'no-referrer';
            image.onclick = () => window.open(data.picture, '_blank', 'noopener,noreferrer');
            image.onerror = () => image.remove();
            image.onload = place;
            image.src = data.picture;
            body.append(image);
        }
        body.append(el('h3', data.title));
        if (data.heading) body.append(el('h4', data.heading));
        const leftovers = [];
        let room = 600;
        for (const line of data.summary) {
            if (room < 80) { leftovers.push(line); continue; }
            const [shown, hidden] = shorten(line, room);
            body.append(el('p', shown));
            room -= shown.length;
            if (hidden) leftovers.push(hidden);
        }
        if (!data.summary.length) body.append(el('p', 'This article has no short introduction.'));
        const extra = [{ name: '', lines: leftovers }, ...data.rest];
        const more = el('div');
        more.hidden = true;
        body.append(more);
        const actions = el('div', '', 'ri-actions');
        if (data.facts.length || extra.some(s => s.lines.length)) {
            const toggle = button(actions, 'Show more', () => {
                if (!more.childElementCount) {
                    if (data.facts.length) {
                        const list = el('dl');
                        for (const [label, value] of data.facts) list.append(el('dt', label), el('dd', value));
                        more.append(list);
                    }
                    for (const section of extra) {
                        if (section.name && section.lines.length) more.append(el('h4', section.name));
                        for (const line of section.lines.slice(0, 20)) more.append(el('p', line));
                    }
                }
                more.hidden = !more.hidden;
                toggle.textContent = more.hidden ? 'Show more' : 'Show less';
            });
        }
        if (state.choices) button(actions, 'Back to matches', () => { remember(state.term, ''); showOptions(state.choices); });
        else button(actions, 'Not this one?', async () => {
            // Forget a saved choice, then offer everything else that could be meant.
            remember(state.term, '');
            run(state.term, async () => {
                const [english] = await translate([state.term]);
                const found = await search([state.term, english, state.title]);
                const options = [...(state.others || []), ...found]
                    .filter((o, i, list) => o.title !== data.title && list.findIndex(x => x.title === o.title) === i);
                return { term: state.term, options, uncertain: true, query: english || state.title };
            });
        });
        externalLink(actions, 'Open article ↗', wikiURL(data.title));
        body.append(actions, el('small', 'Wiki articles may contain spoilers.'));
    } catch (e) {
        if (id !== serial || !panel) return;
        failure(state.term, e, () => showArticle(state), wikiURL(state.title));
    }
}

function failure(term, error, retry, href) {
    const body = frame(term);
    body.append(el('p', 'The wiki could not be read: ' + error.message));
    const actions = el('div', '', 'ri-actions');
    button(actions, 'Try again', retry);
    externalLink(actions, 'Open on the website ↗', href);
    body.append(actions);
}

// Runs a lookup in the open pop-up and shows whatever it finds.
async function run(term, work) {
    const id = ++serial;
    frame(term).append(el('p', 'Looking up the wiki…'));
    try {
        const result = await work();
        if (id !== serial || !panel) return;
        if (result.title) showArticle(result);
        else showOptions(result);
    } catch (e) {
        if (id !== serial || !panel) return;
        failure(term, e, () => run(term, work), searchURL(term));
    }
}

function lookup(target, x, y) {
    const clicked = target.text !== undefined;
    openPanel(x, y);
    run(clicked ? bestGuess(target.text, target.index) : target.term, () => resolve(target));
}

// ---------- Triggers ----------

function selectedText() {
    const s = getSelection(), box = content();
    if (!s || s.isCollapsed || !box?.contains(s.anchorNode) || !box.contains(s.focusNode)) return '';
    return s.toString().replace(/[\s「」『』“”‘’，。、！？：；…（）《》]+/g, '');
}

// The sentence and character under the pointer, both in simplified Chinese.
function characterAt(e) {
    const line = e.target.closest?.('#cnr-content .cnr-sentence, #cnr-content h2, #cnr-content p');
    if (!line) return null;
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let offset = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (let i = 0; i < node.length; i++) {
            range.setStart(node, i);
            range.setEnd(node, i + 1);
            for (const r of range.getClientRects()) {
                if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
                    if (!isHan(node.data[i])) return null;
                    // Convert in two parts so the position survives conversion.
                    const before = simplify(line.textContent.slice(0, offset + i));
                    return { text: simplify(line.textContent), index: before.length };
                }
            }
        }
        offset += node.length;
    }
    return null;
}

function lookupSelection(text, x, y) {
    if (text.length > 12) {
        openPanel(x, y);
        frame(text.slice(0, 12) + '…').append(el('p', 'Select a name or term of up to 12 characters.'));
        return;
    }
    lookup({ term: simplify(text) }, x, y);
}

const swallow = e => { e.preventDefault(); e.stopImmediatePropagation(); };

// Registered at document start, so these run before the reader's own handlers.
window.addEventListener('click', e => {
    if (!root()) return;
    if (panel?.contains(e.target)) return;
    const wikiButton = e.target.closest?.('.cnr-selection-actions > button[data-ri-wiki]');
    if (wikiButton) {
        swallow(e);
        const text = selectedText(), rect = wikiButton.parentElement.getBoundingClientRect();
        if (!text) return;
        getSelection().removeAllRanges();
        lookupSelection(text, rect.left, rect.bottom);
        return;
    }
    const inText = content()?.contains(e.target);
    if (inText && e.ctrlKey && !e.altKey && !e.metaKey) {
        swallow(e);
        const text = selectedText();
        if (text) { getSelection().removeAllRanges(); lookupSelection(text, e.clientX, e.clientY); return; }
        const target = characterAt(e);
        if (target) lookup(target, e.clientX, e.clientY);
        else close();
        return;
    }
    if (panel?.isConnected) {
        close();
        // Like the dictionary: a plain click on the page only closes the pop-up.
        // It must not also turn a page or start narration. Controls still work.
        if (!e.altKey && !e.target.closest?.('.cx-ui, #cnr-page-nav, button, a, input, select, textarea')) swallow(e);
    }
}, true);

window.addEventListener('keydown', e => {
    if (!panel?.isConnected) return;
    if (e.key === 'Escape') { swallow(e); close(); return; }
    // Typing in the search box must not trigger reader shortcuts.
    if (panel.contains(e.target) && e.target.matches('input')) {
        e.stopImmediatePropagation();
        if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.target.form.requestSubmit(); }
    }
}, true);

// Older reader versions have no Wiki button in the selection toolbar: add one.
new MutationObserver(() => {
    for (const bar of root()?.querySelectorAll('.cnr-selection-actions') || []) {
        if (bar.querySelector('[data-ri-wiki]')) continue;
        const b = el('button', 'Wiki');
        b.type = 'button';
        b.dataset.riWiki = '1';
        bar.append(b);
    }
}).observe(document, { childList: true, subtree: true });
})();
