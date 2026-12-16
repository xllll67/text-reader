(function () {
  'use strict';

  var KEY = 'LPAP';
  var MANIFEST_URL = 'books.json';
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var state = {
    books: [],
    current: null,
    view: 'reader',
    manifestError: null,
    headings: [],
    tocMap: {},
    activeId: '',
    activeLinks: [],
    loadSeq: 0,
    suppressSave: false,
    saveTimer: 0,
    scrollRaf: 0
  };

  var els = {};
  var mdInstance = null;

  document.addEventListener('DOMContentLoaded', init);

  function init() {
    els.readerView = $('#reader-view');
    els.shelfView = $('#shelf-view');
    els.content = $('#content');
    els.shelfGrid = $('#shelf-grid');
    els.shelfEmpty = $('#shelf-empty');
    els.sidenav = $('#sidenav');
    els.tocnav = $('#tocnav');
    els.curbookTitle = $('#curbook-title');
    els.topTitle = $('#top-title');
    els.drawerTitle = $('#drawer-title');
    els.bar = $('#bar');
    els.toTop = $('#toTop');
    els.toc = $('#toc');
    els.aa = $('#aa');
    els.mathwarn = $('#mathwarn');
    els.backRead = $('#back-read');

    if (getStored(KEY + '_side_collapsed') === '1') els.readerView.classList.add('side-collapsed');

    bindEvents();
    if (window.__markAA) window.__markAA();
    refreshManifest().then(function () { onRoute(); });
  }

  function bindEvents() {
    document.addEventListener('click', onDocClick);
    document.addEventListener('input', onAAInput);
    document.addEventListener('change', onAAChange);
    window.addEventListener('hashchange', onRoute);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', function () {
      if (window.__markAA) window.__markAA();
      if (window.innerWidth > 980) closeDrawer();
      updateScrollUI();
    });
    window.addEventListener('pagehide', flushProgress);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) flushProgress();
      else if (state.view === 'shelf') refreshManifest();
    });
    window.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { closeAA(); closeDrawer(); }
    });
    document.addEventListener('keydown', function (ev) {
      var card = ev.target && ev.target.closest ? ev.target.closest('.book-card') : null;
      if (card && (ev.key === 'Enter' || ev.key === ' ')) {
        ev.preventDefault();
        goBook(card.getAttribute('data-id'));
      }
    });
    document.addEventListener('keydown', function (ev) {
      var el = ev.target;
      if (ev.key === 'Enter' && el && el.matches && el.matches('#aa input[data-set]')) {
        ev.preventDefault();
        commitNumber(el);
      }
    });
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function (err) { console.warn('SW:', err); });
      });
    }
  }

  function onDocClick(ev) {
    var t = ev.target;
    if (!t || !t.closest) return;

    var pal = t.closest('#aa [data-pal]');
    if (pal) {
      if (window.ATYPO) window.ATYPO.setPal(pal.getAttribute('data-pal'));
      if (window.__markAA) window.__markAA();
      return;
    }

    var card = t.closest('.book-card');
    if (card) { goBook(card.getAttribute('data-id')); return; }

    var tocLink = t.closest('#sidenav a, #tocnav a');
    if (tocLink) {
      ev.preventDefault();
      jumpTo(tocLink.getAttribute('data-target'));
      if (tocLink.closest('#tocnav')) closeDrawer();
      return;
    }

    var innerLink = t.closest('#content a[href^="#"]');
    if (innerLink) {
      var raw = innerLink.getAttribute('href') || '';
      var target = raw.slice(1);
      try { target = decodeURIComponent(target); } catch (e) {}
      if (target && document.getElementById(target)) {
        ev.preventDefault();
        jumpTo(target);
        return;
      }
    }

    var actEl = t.closest('[data-act]');
    if (actEl) {
      var act = actEl.getAttribute('data-act');
      if (act === 'aa') { toggleAA(); return; }
      closeAA();
      if (act === 'expand') { setSideCollapsed(false); return; }
      if (act === 'collapse') { setSideCollapsed(true); return; }
      if (act === 'drawer') { openDrawer(); return; }
      if (act === 'drawer-close') { closeDrawer(); return; }
      if (act === 'shelf') { closeDrawer(); goShelf(); return; }
      if (act === 'shelf-refresh') { refreshManifest(); return; }
      if (act === 'back-read') { backToReading(); return; }
      if (act === 'top') { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    }

    if (!t.closest('#aa')) closeAA();
  }

  function toggleAA() {
    var open = els.aa.classList.toggle('open');
    var btn = $('[data-act="aa"]');
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open && window.__markAA) window.__markAA();
  }

  function closeAA() {
    if (!els.aa || !els.aa.classList.contains('open')) return;
    els.aa.classList.remove('open');
    var btn = $('[data-act="aa"]');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function formatNum(v) {
    var n = parseFloat(v);
    return isFinite(n) ? String(Math.round(n * 1000) / 1000) : '';
  }

  function onAAInput(ev) {
    var inp = ev.target;
    if (!inp || !inp.matches || !inp.matches('#aa input[data-set]') || !window.ATYPO) return;
    var v = parseFloat(inp.value);
    if (!isFinite(v)) return;
    var min = parseFloat(inp.getAttribute('min'));
    var max = parseFloat(inp.getAttribute('max'));
    if ((isFinite(min) && v < min) || (isFinite(max) && v > max)) return;
    v = Math.round(v * 1000) / 1000;
    window.ATYPO.set(inp.getAttribute('data-set'), String(v));
    if (window.__markAA) window.__markAA();
  }

  function commitNumber(inp) {
    if (!inp || !window.ATYPO) return;
    var k = inp.getAttribute('data-set');
    var v = parseFloat(inp.value);
    if (!isFinite(v)) { inp.value = formatNum(window.ATYPO.get(k)); return; }
    var min = parseFloat(inp.getAttribute('min'));
    var max = parseFloat(inp.getAttribute('max'));
    if (isFinite(min) && v < min) v = min;
    if (isFinite(max) && v > max) v = max;
    v = Math.round(v * 1000) / 1000;
    window.ATYPO.set(k, String(v));
    inp.value = formatNum(window.ATYPO.get(k));
    if (window.__markAA) window.__markAA();
  }

  function onAAChange(ev) {
    var t = ev.target;
    if (!t || !t.matches) return;
    if (t.matches('#aa input[data-set]')) { commitNumber(t); return; }
    if (t.matches('#aa select[data-font-select]') && window.ATYPO) {
      window.ATYPO.set('font', t.value);
      if (window.__markAA) window.__markAA();
    }
  }

  function setSideCollapsed(v) {
    els.readerView.classList.toggle('side-collapsed', !!v);
    try { localStorage.setItem(KEY + '_side_collapsed', v ? '1' : '0'); } catch (e) {}
  }

  function openDrawer() {
    if (!els.toc) return;
    els.toc.classList.add('open');
    els.toc.setAttribute('aria-hidden', 'false');
  }

  function closeDrawer() {
    if (!els.toc) return;
    els.toc.classList.remove('open');
    els.toc.setAttribute('aria-hidden', 'true');
  }

  function parseRoute() {
    var h = location.hash || '';
    if (h === '#/shelf') return { view: 'shelf' };
    var m = h.match(/^#\/book\/(.+)$/);
    if (m) {
      var id = m[1];
      try { id = decodeURIComponent(id); } catch (e) {}
      return { view: 'book', id: id };
    }
    return null;
  }

  function onRoute() {
    var r = parseRoute();
    if (!r) {
      var last = getStored(KEY + '_book');
      var b = findBook(last) || state.books[0];
      if (b) { replaceBookHash(b.id); openBook(b.id); }
      else showShelf();
      return;
    }
    if (r.view === 'shelf') { showShelf(); return; }
    openBook(r.id);
  }

  function bookHash(id) { return '#/book/' + encodeURIComponent(id); }
  function replaceBookHash(id) { try { history.replaceState(null, '', bookHash(id)); } catch (e) { location.hash = bookHash(id); } }

  function goBook(id) {
    if (!id) return;
    var h = bookHash(id);
    if (location.hash === h) openBook(id);
    else location.hash = h;
  }

  function goShelf() {
    if (location.hash === '#/shelf') showShelf();
    else location.hash = '#/shelf';
  }

  function backToReading() {
    if (state.current && findBook(state.current)) goBook(state.current);
    else if (state.books[0]) goBook(state.books[0].id);
    else goShelf();
  }

  function refreshManifest() {
    return fetch(MANIFEST_URL + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        var books = Array.isArray(data) ? data : ((data && data.books) || []);
        state.books = books.map(normalizeBook).filter(function (b) { return b.id; });
        state.manifestError = null;
        if (state.view === 'shelf') renderShelf();
        var cur = findBook(state.current);
        if (cur) updateChromeTitle(cur);
        if (els.backRead) els.backRead.textContent = cur ? '返回阅读' : (state.books.length ? '开始阅读' : '返回阅读');
        return true;
      })
      .catch(function (err) {
        state.manifestError = err || new Error('读取失败');
        if (state.view === 'shelf') renderShelf();
        return false;
      });
  }

  function normalizeBook(b) {
    b = b || {};
    return {
      id: String(b.id || ''),
      title: String(b.title || b.id || '未命名'),
      author: String(b.author || ''),
      type: String(b.type || 'txt').toLowerCase(),
      file: String(b.file || ('books/' + (b.id || ''))),
      size: Number(b.size) || 0,
      chars: Number(b.chars) || 0,
      mtime: b.mtime != null ? String(b.mtime) : '',
      order: Number(b.order) || 0
    };
  }

  function findBook(id) {
    if (!id) return null;
    for (var i = 0; i < state.books.length; i++) {
      if (state.books[i].id === id) return state.books[i];
    }
    return null;
  }

  function updateChromeTitle(meta) {
    if (!meta) return;
    els.curbookTitle.textContent = meta.title;
    els.topTitle.textContent = meta.title;
    els.drawerTitle.textContent = meta.title;
    document.title = meta.title + ' · 文本阅读器';
  }

  function showShelf() {
    if (state.current) flushProgress();
    state.view = 'shelf';
    els.readerView.hidden = true;
    els.shelfView.hidden = false;
    closeAA();
    closeDrawer();
    document.title = '书架 · 文本阅读器';
    if (els.bar) els.bar.style.width = '0';
    if (els.toTop) els.toTop.classList.remove('show');
    window.scrollTo(0, 0);
    if (els.backRead) els.backRead.textContent = (state.current && findBook(state.current)) ? '返回阅读' : (state.books.length ? '开始阅读' : '返回阅读');
    renderShelf();
    refreshManifest();
  }

  function renderShelf() {
    var grid = els.shelfGrid;
    var empty = els.shelfEmpty;
    grid.innerHTML = '';
    var books = state.books;
    if (!books.length) {
      empty.hidden = false;
      var ps = $$('p', empty);
      if (ps.length > 1) {
        var extra = ps[ps.length - 1];
        if (state.manifestError) {
          var msg = state.manifestError.message || String(state.manifestError);
          extra.textContent = '无法读取 books.json：' + msg + '。请确认已运行 scripts/build_manifest.py，并通过 http(s) 访问。';
        } else {
          extra.textContent = '往 books/ 目录放入 Markdown、TXT 或 HTML 文件后刷新即可。';
        }
      }
      return;
    }
    empty.hidden = true;
    books.forEach(function (b) {
      var prog = readProgress(b.id);
      var card = document.createElement('article');
      card.className = 'book-card' + (b.id === state.current ? ' current' : '');
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('data-id', b.id);
      card.title = b.title;

      var top = document.createElement('div');
      top.className = 'bc-top';
      var badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = b.type.toUpperCase();
      top.appendChild(badge);
      var pt = document.createElement('span');
      pt.className = 'bc-prog-text';
      var pct = prog ? Math.round((prog.pct || 0) * 100) : 0;
      pt.textContent = prog ? (pct >= 99 ? '已读完' : '读至 ' + pct + '%') : '未开始';
      top.appendChild(pt);
      card.appendChild(top);

      var h = document.createElement('h2');
      h.className = 'bc-title';
      h.textContent = b.title;
      card.appendChild(h);

      if (b.author) {
        var au = document.createElement('div');
        au.className = 'bc-author';
        au.textContent = b.author;
        card.appendChild(au);
      }

      var bar = document.createElement('div');
      bar.className = 'bc-progress';
      var fill = document.createElement('i');
      fill.style.width = Math.min(100, Math.max(0, pct)) + '%';
      bar.appendChild(fill);
      card.appendChild(bar);

      var foot = document.createElement('div');
      foot.className = 'bc-foot';
      var left = document.createElement('span');
      left.textContent = b.chars ? formatChars(b.chars) : formatSize(b.size);
      var right = document.createElement('span');
      right.textContent = prog && prog.t ? ('最近 ' + formatDate(prog.t)) : '尚未阅读';
      foot.appendChild(left);
      foot.appendChild(right);
      card.appendChild(foot);

      grid.appendChild(card);
    });
  }

  function openBook(id) {
    var meta = findBook(id);
    if (!meta) { goShelf(); return; }

    flushProgress();
    state.suppressSave = true;
    state.current = id;
    state.view = 'book';
    try { localStorage.setItem(KEY + '_book', id); } catch (e) {}
    els.readerView.hidden = false;
    els.shelfView.hidden = true;
    updateChromeTitle(meta);
    clearToc();
    els.content.className = 'loading';
    els.content.innerHTML = '<p class="loading">正在载入…</p>';
    window.scrollTo(0, 0);
    updateScrollUI();

    var seq = ++state.loadSeq;
    var url = encodePath(meta.file) + '?v=' + (meta.mtime ? encodeURIComponent(meta.mtime) : Date.now());
    var load;
    if (meta.type === 'html') {
      load = fetch(url).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
      }).then(function (t) { return renderHtml(t); });
    } else if (meta.type === 'md') {
      load = fetch(url).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
      }).then(function (t) { return renderMarkdown(t, meta); });
    } else {
      load = fetch(url).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.arrayBuffer();
      }).then(function (buf) { return renderTxt(decodeBuffer(buf), meta); });
    }

    load.then(function (result) {
      if (seq !== state.loadSeq) return;
      els.content.className = '';
      els.content.innerHTML = result.html;
      finishContent(meta, seq, result.after);
    }).catch(function (err) {
      if (seq !== state.loadSeq) return;
      state.suppressSave = false;
      els.content.className = '';
      renderLoadError(meta, err);
    });
  }

  function finishContent(meta, seq, after) {
    if (after) { try { after(els.content); } catch (e) {} }
    setupLinks(els.content);
    setupHeadings();
    buildToc();
    restoreProgress(meta.id);
    typeset().then(function () {
      if (seq !== state.loadSeq) return;
      restoreProgress(meta.id);
      setTimeout(function () {
        if (seq !== state.loadSeq) return;
        restoreProgress(meta.id);
        state.suppressSave = false;
        updateScrollUI();
      }, 120);
    });
  }

  function setupLinks(root) {
    $$('a[href]', root).forEach(function (a) {
      var href = a.getAttribute('href') || '';
      if (/^https?:\/\//i.test(href)) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
    });
  }

  function setupHeadings() {
    var n = 0;
    $$('h1, h2, h3, h4', els.content).forEach(function (h) {
      if (!h.id) { n++; h.id = 'sec-' + n; }
    });
  }

  function clearToc() {
    state.headings = [];
    state.tocMap = {};
    state.activeId = '';
    state.activeLinks = [];
    if (els.sidenav) els.sidenav.innerHTML = '';
    if (els.tocnav) els.tocnav.innerHTML = '';
  }

  function headingLabel(h) {
    var num = h.querySelector('.chnum, .sn');
    if (num) {
      var prefix = (num.textContent || '').replace(/\s+/g, ' ').trim();
      if (h.tagName === 'H2') prefix = prefix.replace(/^第\s*/, '').replace(/\s*章$/, '');
      var rest = '';
      for (var i = 0; i < h.childNodes.length; i++) {
        var node = h.childNodes[i];
        if (node === num) continue;
        rest += (node.nodeType === 3 ? node.nodeValue : (node.textContent || ''));
      }
      rest = rest.replace(/\s+/g, ' ').trim();
      if (prefix && rest) return prefix + ' ' + rest;
      return prefix || rest || (h.textContent || '').trim();
    }
    return (h.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function buildToc() {
    var heads = $$('h2[id], h3[id], h4[id]', els.content);
    state.headings = heads;
    state.tocMap = {};
    state.activeId = '';
    state.activeLinks = [];
    els.sidenav.innerHTML = '';
    els.tocnav.innerHTML = '';
    if (!heads.length) {
      var empty = document.createElement('div');
      empty.className = 'toc-empty';
      empty.textContent = '本文没有分章目录';
      els.sidenav.appendChild(empty);
      els.tocnav.appendChild(empty.cloneNode(true));
      return;
    }
    heads.forEach(function (h) {
      var cls = h.tagName === 'H2' ? 'ch' : (h.tagName === 'H3' ? 'sub' : 'sub2');
      var label = headingLabel(h);
      var links = [];
      [els.sidenav, els.tocnav].forEach(function (nav) {
        var a = document.createElement('a');
        a.className = cls;
        a.href = '#';
        a.setAttribute('data-target', h.id);
        a.textContent = label;
        nav.appendChild(a);
        links.push(a);
      });
      state.tocMap[h.id] = links;
    });
    updateScrollUI();
  }

  function jumpTo(id) {
    var el = document.getElementById(id);
    if (!el) return;
    var top = el.getBoundingClientRect().top + (window.scrollY || window.pageYOffset || 0) - 68;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }

  function keepTocVisible(link) {
    var nav = els.sidenav;
    if (!nav || !link || link.parentNode !== nav || nav.offsetParent === null) return;
    var nr = nav.getBoundingClientRect();
    var lr = link.getBoundingClientRect();
    if (lr.top < nr.top + 30) nav.scrollTop -= (nr.top + 30 - lr.top);
    else if (lr.bottom > nr.bottom - 30) nav.scrollTop += (lr.bottom - nr.bottom + 30);
  }

  function onScroll() {
    if (state.scrollRaf) return;
    state.scrollRaf = requestAnimationFrame(function () {
      state.scrollRaf = 0;
      updateScrollUI();
      if (!state.suppressSave) scheduleSave();
    });
  }

  function updateScrollUI() {
    var y = window.scrollY || window.pageYOffset || 0;
    var max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    var pct = Math.min(1, Math.max(0, y / max));
    if (els.bar) els.bar.style.width = (pct * 100).toFixed(2) + '%';
    if (els.toTop) els.toTop.classList.toggle('show', y > 900 && state.view === 'book');
    if (!state.headings.length || state.view !== 'book') return;
    var probe = y + 130;
    var cur = null;
    for (var i = 0; i < state.headings.length; i++) {
      var h = state.headings[i];
      var top = h.getBoundingClientRect().top + y;
      if (top <= probe) cur = h;
      else break;
    }
    var activeId = cur ? cur.id : '';
    if (activeId !== state.activeId) {
      if (state.activeId) {
        (state.tocMap[state.activeId] || []).forEach(function (a) { a.classList.remove('on'); });
      }
      state.activeId = activeId;
      var newLinks = activeId ? (state.tocMap[activeId] || []) : [];
      newLinks.forEach(function (a) { a.classList.add('on'); });
      state.activeLinks = newLinks;
      if (newLinks.length) keepTocVisible(newLinks[0]);
    }
  }

  function scheduleSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(saveProgress, 350);
  }

  function saveProgress() {
    if (state.suppressSave || !state.current || state.view !== 'book') return;
    var y = Math.max(0, Math.round(window.scrollY || window.pageYOffset || 0));
    var max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    var pct = Math.min(1, Math.max(0, y / max));
    try {
      localStorage.setItem(KEY + '_prog_' + state.current, JSON.stringify({ y: y, pct: pct, t: Date.now() }));
    } catch (e) {}
  }

  function flushProgress() {
    clearTimeout(state.saveTimer);
    saveProgress();
  }

  function readProgress(id) {
    try {
      var p = JSON.parse(localStorage.getItem(KEY + '_prog_' + id) || 'null');
      return p && typeof p.y === 'number' ? p : null;
    } catch (e) { return null; }
  }

  function restoreProgress(id) {
    var p = readProgress(id);
    var y = p && typeof p.y === 'number' ? p.y : 0;
    var max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo(0, Math.min(y, max));
  }

  function typeset() {
    if (!window.MathJax || !MathJax.typesetPromise) {
      if (els.mathwarn) els.mathwarn.style.display = 'block';
      return Promise.resolve();
    }
    var ready = (MathJax.startup && MathJax.startup.promise) ? MathJax.startup.promise : Promise.resolve();
    return ready.then(function () {
      return MathJax.typesetPromise([els.content]);
    }).catch(function (err) {
      console.warn('MathJax:', err);
    });
  }

  function renderLoadError(meta, err) {
    clearToc();
    els.content.innerHTML = '';
    var box = document.createElement('div');
    box.className = 'book-error';
    var h = document.createElement('h2');
    h.textContent = '载入失败：' + meta.title;
    var p = document.createElement('p');
    p.textContent = '无法读取 ' + meta.file + '（' + (err && err.message ? err.message : err) + '）。';
    box.appendChild(h);
    box.appendChild(p);
    els.content.appendChild(box);
    updateScrollUI();
  }

  function decodeBuffer(buf) {
    var bytes = new Uint8Array(buf);
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
      return new TextDecoder('utf-8').decode(bytes.subarray(3));
    }
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
      try { return new TextDecoder('utf-16le').decode(bytes.subarray(2)); } catch (e) {}
    }
    if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
      try { return new TextDecoder('utf-16be').decode(bytes.subarray(2)); } catch (e) {}
    }
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch (e) {
      try { return new TextDecoder('gb18030').decode(bytes); }
      catch (e2) { return new TextDecoder('utf-8').decode(bytes); }
    }
  }

  function splitFrontMatter(text) {
    var m = text.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/);
    if (!m) return { body: text, meta: {} };
    var meta = {};
    m[1].split(/\r?\n/).forEach(function (line) {
      var i = line.indexOf(':');
      if (i > 0) meta[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
    });
    return { body: text.slice(m[0].length), meta: meta };
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (m) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m];
    });
  }

  function slugify(text) {
    return String(text || '').trim().toLowerCase()
      .replace(/[\s\u3000]+/g, '-')
      .replace(/[^\p{L}\p{N}_-]/gu, '')
      .replace(/^-+|-+$/g, '') || '';
  }

  function getMd() {
    if (!mdInstance && window.markdownit) {
      mdInstance = window.markdownit({ html: false, linkify: true, breaks: false, typographer: false });
    }
    return mdInstance;
  }

  function protectMath(src) {
    var tokens = [];
    var re = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)|(?<!\\)\$\$([\s\S]*?)\$\$|(?<!\\)\$([^\n$]+?)\$/g;
    var text = src.replace(re, function (m, code, dm, im) {
      if (code !== undefined) return code;
      var key = 'LPAPMATHTOKEN' + tokens.length + 'END';
      tokens.push(m);
      return key;
    });
    return { text: text, tokens: tokens };
  }

  function restoreMath(root, tokens) {
    if (!tokens.length) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    var re = /LPAPMATHTOKEN(\d+)END/g;
    nodes.forEach(function (node) {
      var val = node.nodeValue;
      if (val.indexOf('LPAPMATHTOKEN') < 0) return;
      var frag = document.createDocumentFragment();
      var last = 0;
      var m;
      re.lastIndex = 0;
      while ((m = re.exec(val))) {
        if (m.index > last) frag.appendChild(document.createTextNode(val.slice(last, m.index)));
        var tex = tokens[parseInt(m[1], 10)];
        frag.appendChild(document.createTextNode(tex === undefined ? m[0] : tex));
        last = m.index + m[0].length;
      }
      if (last < val.length) frag.appendChild(document.createTextNode(val.slice(last)));
      node.parentNode.replaceChild(frag, node);
    });
  }

  function renderMarkdown(text, meta) {
    var md = getMd();
    if (!md) throw new Error('Markdown 解析库未加载');
    var parts = splitFrontMatter(text);
    var protectedSrc = protectMath(parts.body);
    var rendered = md.render(protectedSrc.text);
    var clean = window.DOMPurify ? window.DOMPurify.sanitize(rendered, { ADD_ATTR: ['target'] }) : rendered;
    var root = document.createElement('div');
    root.innerHTML = clean;
    restoreMath(root, protectedSrc.tokens);

    root.querySelectorAll('table').forEach(function (t) {
      if (t.parentElement && t.parentElement.classList.contains('table-wrap')) return;
      var wrap = document.createElement('div');
      wrap.className = 'table-wrap';
      t.parentNode.insertBefore(wrap, t);
      wrap.appendChild(t);
    });

    // 题注（**表 1　…** / **图 2　…**）与关键词行
    root.querySelectorAll('p').forEach(function (p) {
      var firstEl = null;
      var textCount = 0;
      Array.prototype.forEach.call(p.childNodes, function (n) {
        if (n.nodeType === 1) { if (!firstEl) firstEl = n; }
        else if (n.nodeType === 3 && n.nodeValue.trim()) textCount++;
      });
      if (!firstEl || firstEl.tagName !== 'STRONG') return;
      var label = (firstEl.textContent || '').replace(/[\s\u3000]+/g, ' ').trim();
      if (/^(关键词|关键字|Keywords?)\s*[:：]?$/i.test(label)) {
        p.classList.add('kw');
      } else if (textCount === 0 && !p.querySelector('strong ~ *') && /^(表|图|Table|Figure|Tab\.|Fig\.)\s*[\d一二三四五六七八九十]/.test(label)) {
        p.classList.add('caption');
      }
    });

    // 参考文献段落整体缩小为 .refs
    var refHead = Array.prototype.filter.call(root.querySelectorAll('h2, h3'), function (h) {
      var t = (h.textContent || '').replace(/[\s\u3000]+/g, ' ').trim();
      return /^(参考文献|references|bibliography)$/i.test(t);
    })[0];
    if (refHead) {
      var box = document.createElement('div');
      box.className = 'refs';
      var node = refHead.nextSibling;
      refHead.parentNode.insertBefore(box, node);
      while (node && !(node.nodeType === 1 && /^(H1|H2)$/.test(node.tagName))) {
        var next = node.nextSibling;
        box.appendChild(node);
        node = next;
      }
      if (!box.childNodes.length) box.parentNode.removeChild(box);
    }

    var used = {};
    var seq = 0;
    root.querySelectorAll('h1, h2, h3, h4').forEach(function (h) {
      if (h.id) { used[h.id] = true; return; }
      var base = slugify(h.textContent) || ('sec-' + (++seq));
      var id = base;
      if (used[id]) {
        var k = 2;
        while (used[id + '-' + k]) k++;
        id = id + '-' + k;
      }
      used[id] = true;
      h.id = id;
    });
    if (!root.querySelector('h1')) {
      var h1 = document.createElement('h1');
      h1.textContent = meta.title || '';
      root.insertBefore(h1, root.firstChild);
    }
    return { html: root.innerHTML };
  }

  function renderHtml(text) {
    var doc = new DOMParser().parseFromString(text, 'text/html');
    doc.querySelectorAll('script,style,link,meta,base,iframe,object,embed,form').forEach(function (n) { n.remove(); });
    doc.querySelectorAll('#mathwarn').forEach(function (n) { n.remove(); });
    var root = doc.querySelector('main') || doc.body;
    var html = root ? root.innerHTML : text;
    if (window.DOMPurify) {
      html = window.DOMPurify.sanitize(html, {
        ADD_ATTR: ['target'],
        FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
        FORBID_ATTR: ['onerror', 'onclick', 'onload']
      });
    }
    return { html: html };
  }

  function renderTxt(text, meta) {
    var parts = splitFrontMatter(text);
    var norm = parts.body.replace(/\r\n?/g, '\n');
    var lines = norm.split('\n');
    var chRe = /^(?:第\s*[零〇一二三四五六七八九十百千万两\d]+\s*[章节卷回部篇集]|卷\s*[零〇一二三四五六七八九十百千万两\d]+|Chapter\s+\d+|序章|楔子|前言|后记|尾声)(?:[\s:：、.．\-].*)?$/;
    var idx = [];
    lines.forEach(function (l, i) {
      var s = l.trim();
      if (s && s.length <= 80 && chRe.test(s)) idx.push(i);
    });
    var chunks = [];
    if (idx.length >= 2) {
      if (idx[0] > 0) {
        var pre = lines.slice(0, idx[0]).join('\n').trim();
        if (pre) chunks.push({ title: null, text: pre });
      }
      idx.forEach(function (start, k) {
        var end = (k + 1 < idx.length) ? idx[k + 1] : lines.length;
        chunks.push({ title: lines[start].trim(), text: lines.slice(start + 1, end).join('\n') });
      });
    } else {
      chunks.push({ title: null, text: norm.trim() });
    }
    var out = '<h1>' + escapeHtml(meta.title || '') + '</h1>';
    var ch = 0;
    chunks.forEach(function (c) {
      if (c.title) { ch++; out += '<h2 id="txt-' + ch + '">' + escapeHtml(c.title) + '</h2>'; }
      c.text.split('\n').forEach(function (line) {
        var s = line.trim();
        if (s) out += '<p>' + escapeHtml(s) + '</p>';
      });
    });
    return { html: out };
  }

  function encodePath(p) {
    return String(p).split('/').map(encodeURIComponent).join('/');
  }

  function getStored(k) {
    try { return localStorage.getItem(k); } catch (e) { return null; }
  }

  function formatChars(n) {
    if (n >= 10000) return (n / 10000).toFixed(n >= 100000 ? 0 : 1) + ' 万字';
    return n + ' 字';
  }

  function formatSize(n) {
    if (!n) return '';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }

  function formatDate(t) {
    try {
      var d = new Date(t);
      var now = new Date();
      if (d.toDateString() === now.toDateString()) return '今天';
      var y = new Date(now.getTime() - 86400000);
      if (d.toDateString() === y.toDateString()) return '昨天';
      return (d.getMonth() + 1) + '月' + d.getDate() + '日';
    } catch (e) { return ''; }
  }

  window.__markAA = function (force) {
    var p = els.aa || $('#aa');
    if (!p || !window.ATYPO) return;
    var root = document.documentElement;
    $$('[data-pal]', p).forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-pal') === root.dataset.pal);
    });
    var sel = $('select[data-font-select]', p);
    if (sel) sel.value = root.dataset.font;
    $$('input[data-set]', p).forEach(function (inp) {
      if (!force && document.activeElement === inp) return;
      inp.value = formatNum(window.ATYPO.get(inp.getAttribute('data-set')));
    });
  };
})();
